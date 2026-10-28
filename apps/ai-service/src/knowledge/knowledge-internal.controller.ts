import { safeTokenEquals } from '@incident/shared';
import { Controller, Headers, Param, Post, UnauthorizedException } from '@nestjs/common';
import { KnowledgeService } from './knowledge.service';

@Controller('knowledge/internal')
export class KnowledgeInternalController {
  constructor(private readonly knowledge: KnowledgeService) {}
  @Post('files/:fileId/deleted')
  async deleted(@Param('fileId') fileId: string, @Headers('x-ai-service-token') token?: string, @Headers('x-organization-id') organizationId?: string) {
    if (!safeTokenEquals(token, process.env.AI_SERVICE_TOKEN) || !organizationId) throw new UnauthorizedException('invalid File Service credentials');
    await this.knowledge.invalidateFile(fileId, organizationId);
    return { success: true };
  }
}
