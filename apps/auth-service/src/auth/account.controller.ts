import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { IsBoolean, IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { AccountLifecycleService } from './account-lifecycle.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { PlatformGuard } from '../common/guards/platform.guard';
import { Roles } from '../common/decorators/role.decorator';
import { Role } from '../common/enums/role.enum';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtPayload } from './auth.types';

const PASSWORD = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).+$/;

class InviteDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsEnum(Role) role!: Role;
}
class AcceptInviteDto {
  @IsString() @MinLength(20) @MaxLength(100) token!: string;
  @IsString() @IsNotEmpty() @MaxLength(120) fullName!: string;
  @IsString() @MinLength(10) @MaxLength(128) @Matches(PASSWORD, { message: 'password must contain uppercase, lowercase, and number' }) password!: string;
}
class ForgotPasswordDto {
  @IsEmail() @MaxLength(254) email!: string;
}
class ResetPasswordDto {
  @IsString() @MinLength(20) @MaxLength(100) token!: string;
  @IsString() @MinLength(10) @MaxLength(128) @Matches(PASSWORD, { message: 'password must contain uppercase, lowercase, and number' }) password!: string;
}
class SuspensionDto {
  @IsBoolean() suspended!: boolean;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

@Controller('auth')
export class AccountController {
  constructor(private readonly accounts: AccountLifecycleService) {}

  @Post('invitations')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OWNER, Role.ADMIN)
  invite(@CurrentUser() user: JwtPayload, @Body() dto: InviteDto) {
    return this.accounts.invite(user, dto);
  }

  @Get('invitations')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OWNER, Role.ADMIN)
  listInvitations(@CurrentUser() user: JwtPayload) {
    return this.accounts.listInvitations(user);
  }

  @Delete('invitations/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.OWNER, Role.ADMIN)
  revoke(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.accounts.revokeInvitation(user, id);
  }

  @Get('invitations/lookup')
  lookup(@Query('token') token = '') {
    return this.accounts.lookupInvitation(token);
  }

  @Post('invitations/accept')
  accept(@Body() dto: AcceptInviteDto) {
    return this.accounts.acceptInvitation(dto);
  }

  @Post('password/forgot')
  @HttpCode(202)
  forgot(@Body() dto: ForgotPasswordDto) {
    return this.accounts.requestPasswordReset(dto.email);
  }

  @Post('password/reset')
  @HttpCode(200)
  reset(@Body() dto: ResetPasswordDto) {
    return this.accounts.resetPassword(dto.token, dto.password);
  }
}

/** The company operating IncidentFlow: every customer organization. */
@Controller('auth/platform')
@UseGuards(JwtAuthGuard, PlatformGuard)
export class PlatformController {
  constructor(private readonly accounts: AccountLifecycleService) {}

  @Get('organizations')
  organizations(@Query('search') search?: string, @Query('page') page?: string, @Query('limit') limit?: string) {
    // Parsed here: optional numeric query params must not 400 when absent.
    const int = (v?: string) => (v !== undefined && /^\d+$/.test(v) ? Number(v) : undefined);
    return this.accounts.platformOrganizations({ search: search?.slice(0, 100), page: int(page), limit: int(limit) });
  }

  @Get('stats')
  stats() {
    return this.accounts.platformStats();
  }

  @Patch('organizations/:id/suspension')
  suspend(@CurrentUser() user: JwtPayload, @Param('id') id: string, @Body() dto: SuspensionDto) {
    return this.accounts.setSuspension(user, id, dto.suspended, dto.reason);
  }
}
