import { Body, Controller, Delete, Get, Param, Post, Query, Res, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_UPLOAD_BYTES } from './file-validation';
import { FilesService } from './files.service';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { AuthUser } from '../auth/auth-user.interface';

@Controller('files')
@UseGuards(JwtAuthGuard)
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 4 } }))
  upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: { originalname: string; mimetype?: string; buffer: Buffer } | undefined,
    @Body('incidentId') incidentId?: string,
  ) {
    return this.files.upload(file, user.orgId, user.sub, incidentId || undefined);
  }

  @Get(':fileId/content')
  async content(
    @CurrentUser() user: AuthUser,
    @Param('fileId') fileId: string,
    @Res({ passthrough: true }) res: { setHeader(name: string, value: string): void },
  ) {
    const { file, stream } = await this.files.openContent(fileId, user.orgId);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.fileName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (file.sizeBytes) res.setHeader('Content-Length', String(file.sizeBytes));
    return new StreamableFile(stream);
  }

  @Post('initiate-upload')
  initiateUpload(@CurrentUser() user: AuthUser, @Body() dto: InitiateUploadDto) {
    return this.files.initiateUpload(dto, user.orgId, user.sub);
  }

  @Post('complete-upload')
  completeUpload(@CurrentUser() user: AuthUser, @Body() dto: CompleteUploadDto) {
    return this.files.completeUpload(dto, user.orgId);
  }

  @Get(':fileId/download-url')
  getDownloadUrl(@CurrentUser() user: AuthUser, @Param('fileId') fileId: string) {
    return this.files.getDownloadUrl(fileId, user.orgId);
  }

  @Get()
  listByIncident(
    @CurrentUser() user: AuthUser,
    @Query('incidentId') incidentId?: string
  ) {
    return this.files.listByIncident(user.orgId, incidentId);
  }

  @Delete(':fileId')
  softDelete(
    @Param('fileId') fileId: string,
    @CurrentUser() user: AuthUser
  ) {
    return this.files.softDelete(fileId, user.orgId);
  }
}