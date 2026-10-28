import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { createLogger } from '@incident/shared';
import { Prisma } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { Role } from '../common/enums/role.enum';
import { JwtPayload } from './auth.types';
import { MailerService, appUrl } from './mailer.service';
import { hashToken, newSecretToken } from './tokens';
import { AuthService } from './auth.service';

const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;
const RESET_TTL_MS = 3600 * 1000;

/** Invitations, password resets, and platform-operator organization management. */
@Injectable()
export class AccountLifecycleService {
  private readonly logger = createLogger('auth-lifecycle');

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
    private readonly auth: AuthService,
  ) {}

  // ------------------------------------------------------------ invitations

  async invite(actor: JwtPayload, input: { email: string; role: Role }) {
    if (input.role === Role.OWNER && actor.role !== Role.OWNER) throw new ForbiddenException('only an owner can invite another owner');
    const email = input.email.trim().toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('a user with this email already exists');

    // Re-inviting replaces any pending invitation for the same address.
    await this.prisma.invitation.updateMany({
      where: { organizationId: actor.orgId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const { token, hash } = newSecretToken();
    const invitation = await this.prisma.invitation.create({
      data: { organizationId: actor.orgId, email, role: input.role, tokenHash: hash, invitedByUserId: actor.sub, expiresAt: new Date(Date.now() + INVITE_TTL_MS) },
    });
    const org = await this.prisma.organization.findUnique({ where: { id: actor.orgId }, select: { name: true } });
    const inviteUrl = appUrl(`/accept-invite?token=${token}`);
    const emailSent = await this.mailer.send(
      email,
      `You're invited to ${org?.name ?? 'an organization'} on IncidentFlow`,
      `You have been invited to join ${org?.name ?? 'an organization'} on IncidentFlow as ${input.role}.\n\nAccept the invitation (valid for 7 days):\n${inviteUrl}\n\nIf you did not expect this, ignore this email.`,
    );
    this.logger.info({ actorId: actor.sub, invitationId: invitation.id, role: input.role, emailSent, event: 'user_invited' }, 'Invitation created');
    // The link goes only to the authorized inviter, so they can share it when email is not configured.
    return { id: invitation.id, email, role: input.role, expiresAt: invitation.expiresAt, inviteUrl, emailSent };
  }

  listInvitations(actor: JwtPayload) {
    return this.prisma.invitation.findMany({
      where: { organizationId: actor.orgId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async revokeInvitation(actor: JwtPayload, id: string) {
    const result = await this.prisma.invitation.updateMany({
      where: { id, organizationId: actor.orgId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count === 0) throw new NotFoundException('invitation not found');
    return { revoked: true };
  }

  async lookupInvitation(token: string) {
    const invitation = await this.validInvitation(token);
    const org = await this.prisma.organization.findUnique({ where: { id: invitation.organizationId }, select: { name: true } });
    return { email: invitation.email, role: invitation.role, organizationName: org?.name ?? '' };
  }

  async acceptInvitation(input: { token: string; fullName: string; password: string }) {
    const invitation = await this.validInvitation(input.token);
    const passwordHash = await argon2.hash(input.password);
    try {
      const user = await this.prisma.$transaction(async (tx) => {
        // Single use, even under concurrent accepts: only one updateMany wins.
        const claimed = await tx.invitation.updateMany({ where: { id: invitation.id, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date() } });
        if (claimed.count !== 1) throw new BadRequestException('invitation is no longer valid');
        return tx.user.create({
          data: { email: invitation.email, fullName: input.fullName.trim(), role: invitation.role, passwordHash, organizationId: invitation.organizationId },
        });
      });
      this.logger.info({ userId: user.id, invitationId: invitation.id, event: 'invitation_accepted' }, 'Invitation accepted');
      return this.auth.issueSession(user.id);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('a user with this email already exists');
      throw error;
    }
  }

  private async validInvitation(token: string) {
    const invitation = await this.prisma.invitation.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt < new Date()) {
      throw new BadRequestException('this invitation link is invalid or has expired');
    }
    const org = await this.prisma.organization.findUnique({ where: { id: invitation.organizationId }, select: { suspendedAt: true } });
    if (org?.suspendedAt) throw new ForbiddenException('this organization is suspended; contact support');
    return invitation;
  }

  // ------------------------------------------------------------ password reset

  /** Always reports success so it cannot be used to discover accounts. */
  async requestPasswordReset(rawEmail: string) {
    const email = rawEmail.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (user && user.isActive && !user.deletedAt) {
      await this.prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
      const { token, hash } = newSecretToken();
      await this.prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: hash, expiresAt: new Date(Date.now() + RESET_TTL_MS) } });
      const sent = await this.mailer.send(
        email,
        'Reset your IncidentFlow password',
        `Someone requested a password reset for your IncidentFlow account.\n\nReset it here (valid for 1 hour):\n${appUrl(`/reset-password?token=${token}`)}\n\nIf this wasn't you, ignore this email; your password is unchanged.`,
      );
      this.logger.info({ userId: user.id, emailSent: sent, event: 'password_reset_requested' }, sent ? 'Password reset email sent' : 'Password reset requested but SMTP is not configured');
    }
    return { accepted: true };
  }

  async resetPassword(token: string, password: string) {
    const record = await this.prisma.passwordResetToken.findUnique({ where: { tokenHash: hashToken(token) } });
    if (!record || record.usedAt || record.expiresAt < new Date()) throw new BadRequestException('this reset link is invalid or has expired');
    const passwordHash = await argon2.hash(password);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordResetToken.updateMany({ where: { id: record.id, usedAt: null }, data: { usedAt: new Date() } });
      if (claimed.count !== 1) throw new BadRequestException('this reset link is invalid or has expired');
      // New password signs out every existing session.
      await tx.user.update({ where: { id: record.userId }, data: { passwordHash, tokenVersion: { increment: 1 } } });
    });
    this.logger.info({ userId: record.userId, event: 'password_reset' }, 'Password reset');
    return { reset: true };
  }

  // ------------------------------------------------------------ platform operators

  async platformOrganizations(input: { search?: string; page?: number; limit?: number }) {
    const page = Math.max(input.page ?? 1, 1);
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
    const where: Prisma.OrganizationWhereInput = {
      deletedAt: null,
      ...(input.search ? { OR: [{ name: { contains: input.search, mode: 'insensitive' } }, { slug: { contains: input.search, mode: 'insensitive' } }] } : {}),
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.organization.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true, name: true, slug: true, createdAt: true, suspendedAt: true, suspendedReason: true,
          _count: { select: { users: { where: { deletedAt: null, isActive: true } } } },
          users: { where: { role: 'OWNER', deletedAt: null }, select: { email: true, fullName: true }, take: 1, orderBy: { createdAt: 'asc' } },
        },
      }),
      this.prisma.organization.count({ where }),
    ]);
    return {
      items: items.map(({ _count, users, ...org }) => ({ ...org, activeUsers: _count.users, owner: users[0] ?? null })),
      total,
      page,
      limit,
    };
  }

  async platformStats() {
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const [organizations, suspended, users, newOrganizations30d] = await Promise.all([
      this.prisma.organization.count({ where: { deletedAt: null } }),
      this.prisma.organization.count({ where: { deletedAt: null, suspendedAt: { not: null } } }),
      this.prisma.user.count({ where: { deletedAt: null, isActive: true } }),
      this.prisma.organization.count({ where: { deletedAt: null, createdAt: { gte: since } } }),
    ]);
    return { organizations, suspended, users, newOrganizations30d };
  }

  async setSuspension(actor: JwtPayload, organizationId: string, suspended: boolean, reason?: string) {
    const org = await this.prisma.organization.findFirst({ where: { id: organizationId, deletedAt: null } });
    if (!org) throw new NotFoundException('organization not found');
    if (suspended && actor.orgId === organizationId) throw new BadRequestException('you cannot suspend your own organization');
    await this.prisma.$transaction(async (tx) => {
      await tx.organization.update({
        where: { id: organizationId },
        data: suspended ? { suspendedAt: new Date(), suspendedReason: reason?.slice(0, 500) ?? null } : { suspendedAt: null, suspendedReason: null },
      });
      // Suspension revokes every member's refresh tokens immediately.
      if (suspended) await tx.user.updateMany({ where: { organizationId }, data: { tokenVersion: { increment: 1 } } });
    });
    this.logger.warn({ actorId: actor.sub, organizationId, suspended, event: suspended ? 'organization_suspended' : 'organization_reinstated' }, 'Organization suspension changed');
    return { id: organizationId, suspended };
  }
}
