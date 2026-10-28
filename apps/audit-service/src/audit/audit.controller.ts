import { Controller, ForbiddenException, Get, Query, UseGuards } from '@nestjs/common';
import { AuditService } from './audit.service';
import { ListAuditDto } from './dto/list-audit.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth-user.interface';

@Controller('audit')
@UseGuards(JwtAuthGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListAuditDto) {
    // The audit trail is an administrative record.
    if (user.role !== 'OWNER' && user.role !== 'ADMIN') {
      throw new ForbiddenException('only owners and admins can read the audit log');
    }
    return this.audit.list({ ...query, organizationId: user.orgId });
  }
}