import { safeTokenEquals } from '@incident/shared';
import { Controller, Get, Headers, Param, UnauthorizedException } from '@nestjs/common';
import { FilesService } from './files.service';

@Controller('files/internal/ai')
export class FileInternalController {
  constructor(private readonly files: FilesService) {}

  @Get(':fileId/content')
  content(@Param('fileId') fileId: string, @Headers('x-ai-service-token') token?: string, @Headers('x-organization-id') organizationId?: string) {
    if (!safeTokenEquals(token, process.env.AI_SERVICE_TOKEN) || !organizationId) throw new UnauthorizedException('invalid AI service credentials');
    return this.files.getAiTextContent(fileId, organizationId);
  }
}
