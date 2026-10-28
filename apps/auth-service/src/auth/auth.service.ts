import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { Role } from '../common/enums/role.enum';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ListUsersDto } from './dto/list-users.dto';
import { UpdateUserRoleDto } from './dto/update-user-role.dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';
import { AuthTokens, AuthUser, JwtPayload, RefreshPayload } from './auth.types';
import { CreateUserDto } from './dto/create-user.dto';
import { isPlatformAdmin } from './tokens';
import { createLogger } from '@incident/shared';

@Injectable()
export class AuthService {
  private readonly logger = createLogger('auth-service');

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
  ) {}

  async register(dto: RegisterDto): Promise<{ user: AuthUser; tokens: AuthTokens }> {
    const email = this.normalizeEmail(dto.email);
    const passwordHash = await argon2.hash(dto.password);

    // Self-service registration only ever creates a brand-new organization.
    // Joining an existing tenant requires an owner/admin (see createUser);
    // otherwise anyone who knows a slug could register as its OWNER.
    let user;
    try {
      user = await this.prisma.$transaction(async (tx) => {
        const existing = await tx.user.findUnique({ where: { email } });
        if (existing) throw new ConflictException('email already in use');
        const org = await tx.organization.create({
          data: { name: dto.organizationName.trim(), slug: dto.organizationSlug },
        });
        return tx.user.create({
          data: {
            email,
            passwordHash,
            fullName: dto.fullName.trim(),
            role: 'OWNER',
            organizationId: org.id,
          },
        });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const target = String((error.meta as { target?: unknown } | undefined)?.target ?? '');
        throw new ConflictException(target.includes('slug') ? 'organization slug is already taken' : 'email already in use');
      }
      throw error;
    }

    const authUser = this.toAuthUser(user);
    this.logger.info({ userId: user.id, organizationId: user.organizationId, event: 'organization_registered' }, 'Organization registered');
    return { user: authUser, tokens: await this.generateTokens(authUser, user.tokenVersion) };
  }

  async login(dto: LoginDto): Promise<{ user: AuthUser; tokens: AuthTokens }> {
    const user = await this.prisma.user.findUnique({
      where: { email: this.normalizeEmail(dto.email) },
      include: { organization: { select: { suspendedAt: true } } },
    });
    if (!user || user.deletedAt || !user.isActive) {
      // Burn comparable time so response latency does not reveal unknown emails.
      await argon2.verify(await dummyHash(), dto.password).catch(() => false);
      throw new UnauthorizedException('invalid credentials');
    }

    const valid = await argon2.verify(user.passwordHash, dto.password);
    if (!valid) {
      this.logger.warn({ userId: user.id, event: 'login_failed' }, 'Login failed');
      throw new UnauthorizedException('invalid credentials');
    }
    // Checked only after the password so suspension status is not an oracle.
    if (user.organization.suspendedAt) throw new ForbiddenException('this organization is suspended; contact support');

    const authUser = this.toAuthUser(user);
    return { user: authUser, tokens: await this.generateTokens(authUser, user.tokenVersion) };
  }

  /**
   * Rotates a refresh token. Tokens are stateless JWTs bound to the user's
   * tokenVersion, so logout/deactivation/role changes revoke them all.
   */
  async refresh(refreshToken: string): Promise<{ user: AuthUser; tokens: AuthTokens }> {
    let payload: RefreshPayload;
    try {
      payload = await this.jwtService.verifyAsync<RefreshPayload>(refreshToken, {
        secret: requireSecret('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('invalid refresh token');
    }
    if (payload.typ !== 'refresh') throw new UnauthorizedException('invalid refresh token');

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { organization: { select: { suspendedAt: true } } },
    });
    if (!user || user.deletedAt || !user.isActive || user.tokenVersion !== payload.ver || user.organization.suspendedAt) {
      throw new UnauthorizedException('session has been revoked');
    }

    const authUser = this.toAuthUser(user);
    return { user: authUser, tokens: await this.generateTokens(authUser, user.tokenVersion) };
  }

  /** Issues a session for a freshly created user (invitation acceptance). */
  async issueSession(userId: string): Promise<{ user: AuthUser; tokens: AuthTokens }> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const authUser = this.toAuthUser(user);
    return { user: authUser, tokens: await this.generateTokens(authUser, user.tokenVersion) };
  }

  async logout(actor: JwtPayload) {
    await this.prisma.user.updateMany({
      where: { id: actor.sub, organizationId: actor.orgId },
      data: { tokenVersion: { increment: 1 } },
    });
    this.logger.info({ userId: actor.sub, event: 'logout' }, 'User sessions revoked');
    return { success: true };
  }

  async createUser(actor: JwtPayload, dto: CreateUserDto) {
    if (dto.role === Role.OWNER && actor.role !== Role.OWNER) {
      throw new ForbiddenException('only an owner can create another owner');
    }
    const email = this.normalizeEmail(dto.email);
    try {
      const created = await this.prisma.user.create({
        data: {
          email,
          fullName: dto.fullName.trim(),
          role: dto.role,
          passwordHash: await argon2.hash(dto.initialPassword),
          organizationId: actor.orgId,
        },
        select: { id: true, email: true, fullName: true, role: true, isActive: true, createdAt: true },
      });
      this.logger.info({ actorId: actor.sub, targetUserId: created.id, role: created.role, event: 'user_created' }, 'User created');
      return created;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('email already in use');
      }
      throw error;
    }
  }

  async me(userPayload: JwtPayload) {
    const user = await this.prisma.user.findUnique({
      where: { id: userPayload.sub },
      include: { organization: true },
    });

    if (!user || user.deletedAt) throw new UnauthorizedException('user not found');

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
      platform: isPlatformAdmin(user.email),
      organization: {
        id: user.organization.id,
        name: user.organization.name,
        slug: user.organization.slug,
      },
    };
  }

  async listUsers(actor: JwtPayload, query: ListUsersDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const where: Prisma.UserWhereInput = {
      organizationId: actor.orgId,
      deletedAt: null,
      ...(query.role ? { role: query.role } : {}),
      ...(query.isActive !== undefined ? { isActive: query.isActive === 'true' } : {}),
      ...(query.search
        ? {
            OR: [
              { email: { contains: query.search, mode: 'insensitive' } },
              { fullName: { contains: query.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return { items, total, page, limit };
  }

  async updateUserRole(actor: JwtPayload, targetUserId: string, dto: UpdateUserRoleDto) {
    if (actor.role !== 'OWNER' && dto.role === 'OWNER') {
      throw new ForbiddenException('only an owner can grant the owner role');
    }

    const target = await this.requireOrgMember(actor.orgId, targetUserId);

    if (target.role === 'OWNER' && dto.role !== 'OWNER' && actor.role !== 'OWNER') {
      throw new ForbiddenException('only an owner can change another owner\'s role');
    }

    if (target.role === 'OWNER' && dto.role !== 'OWNER') {
      await this.assertNotLastOwner(actor.orgId, targetUserId);
    }

    const updated = await this.prisma.user.update({
      where: { id: target.id },
      data: { role: dto.role, tokenVersion: { increment: 1 } },
      select: { id: true, email: true, fullName: true, role: true, isActive: true },
    });

    this.logger.info(
      { actorId: actor.sub, targetUserId, newRole: dto.role, event: 'user_role_changed' },
      'User role changed',
    );

    return updated;
  }

  async updateUserStatus(actor: JwtPayload, targetUserId: string, dto: UpdateUserStatusDto) {
    const target = await this.requireOrgMember(actor.orgId, targetUserId);

    if (target.id === actor.sub && !dto.isActive) {
      throw new BadRequestException('you cannot deactivate your own account');
    }

    if (target.role === 'OWNER' && !dto.isActive) {
      await this.assertNotLastOwner(actor.orgId, targetUserId);
    }

    const updated = await this.prisma.user.update({
      where: { id: target.id },
      data: { isActive: dto.isActive, ...(dto.isActive ? {} : { tokenVersion: { increment: 1 } }) },
      select: { id: true, email: true, fullName: true, role: true, isActive: true },
    });

    this.logger.info(
      { actorId: actor.sub, targetUserId, isActive: dto.isActive, event: 'user_status_changed' },
      'User status changed',
    );

    return updated;
  }

  private async requireOrgMember(organizationId: string, userId: string) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, organizationId, deletedAt: null },
    });
    if (!user) throw new NotFoundException('user not found in your organization');
    return user;
  }

  private async assertNotLastOwner(organizationId: string, excludingUserId: string) {
    const otherOwners = await this.prisma.user.count({
      where: {
        organizationId,
        role: 'OWNER',
        isActive: true,
        deletedAt: null,
        id: { not: excludingUserId },
      },
    });
    if (otherOwners === 0) {
      throw new BadRequestException('organization must keep at least one active owner');
    }
  }

  private toAuthUser(user: { id: string; email: string; fullName: string; role: string; organizationId: string }): AuthUser {
    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role as Role,
      organizationId: user.organizationId,
      ...(isPlatformAdmin(user.email) ? { platform: true } : {}),
    };
  }

  private normalizeEmail(email: string) {
    return email.trim().toLowerCase();
  }

  private async generateTokens(user: AuthUser, tokenVersion: number): Promise<AuthTokens> {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      orgId: user.organizationId,
      role: user.role,
      // Recomputed from configuration on every issue/refresh, so removing an
      // email from PLATFORM_ADMIN_EMAILS revokes the claim within one TTL.
      ...(isPlatformAdmin(user.email) ? { platform: true } : {}),
    };
    const { platform: _platform, ...refreshBase } = payload;
    const refreshPayload: RefreshPayload = { ...refreshBase, typ: 'refresh', ver: tokenVersion };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: requireSecret('JWT_ACCESS_SECRET'),
        expiresIn: process.env.JWT_ACCESS_EXPIRES ?? '15m',
      }),
      this.jwtService.signAsync(refreshPayload, {
        secret: requireSecret('JWT_REFRESH_SECRET'),
        expiresIn: process.env.JWT_REFRESH_EXPIRES ?? '7d',
      }),
    ]);

    return { accessToken, refreshToken };
  }
}

function requireSecret(name: 'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET'): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

// Hash of a random value, used to equalize login timing for unknown users.
let dummyHashPromise: Promise<string> | null = null;
function dummyHash(): Promise<string> {
  dummyHashPromise ??= argon2.hash(randomBytes(32).toString('hex'));
  return dummyHashPromise;
}
