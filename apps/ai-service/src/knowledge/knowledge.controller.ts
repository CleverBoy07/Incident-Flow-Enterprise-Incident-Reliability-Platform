import { EntitlementClient, paymentRequiredMessage } from '@incident/shared';
import { Body, Controller, ForbiddenException, HttpCode, HttpException, HttpStatus, NotFoundException, Param, Post, UseGuards } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { AiAuthUser } from '../auth/auth-user.interface';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { FileKnowledgeClient } from './file-knowledge-client';
import { KnowledgeService } from './knowledge.service';

class IngestKnowledgeDto {
  @IsString() @IsIn(['RUNBOOK', 'POSTMORTEM', 'SERVICE_DOCUMENTATION', 'ARCHITECTURE', 'INCIDENT_HISTORY', 'TROUBLESHOOTING', 'OTHER']) documentType!: string;
  @IsOptional() @IsString() @MaxLength(120) service?: string;
}

@Controller('knowledge')
@UseGuards(JwtAuthGuard)
export class KnowledgeController {
  private entitlements: Pick<EntitlementClient, 'check'> = new EntitlementClient();
  constructor(private readonly files: FileKnowledgeClient, private readonly knowledge: KnowledgeService) {}
  @Post('files/:fileId/index') @HttpCode(202)
  async index(@CurrentUser() user: AiAuthUser, @Param('fileId') fileId: string, @Body() dto: IngestKnowledgeDto) {
    if (!['OWNER', 'ADMIN'].includes(user.role)) throw new ForbiddenException('Only organization owners and admins can index knowledge documents');
    const entitlement = await this.entitlements.check(user.orgId);
    if (!entitlement.active) throw new HttpException(paymentRequiredMessage(entitlement.reason), HttpStatus.PAYMENT_REQUIRED);
    const file = await this.files.get(fileId, user.orgId);
    if (file.status !== 'SUCCESS') { if (file.status === 'NOT_FOUND') throw new NotFoundException(file.message); return file; }
    return this.knowledge.ingest(user.orgId, user.sub, file.file, dto.documentType, dto.service);
  }
}
