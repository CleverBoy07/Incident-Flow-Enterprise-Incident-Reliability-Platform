import { Body, Controller, Delete, Get, Param, Post, Query } from '@nestjs/common';
import { FilesService } from './files.service';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';

@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post('initiate-upload')
  initiateUpload(@Body() dto: InitiateUploadDto) {
    return this.files.initiateUpload(dto);
  }

  @Post('complete-upload')
  completeUpload(@Body() dto: CompleteUploadDto) {
    return this.files.completeUpload(dto);
  }

  @Get(':fileId/download-url')
  getDownloadUrl(@Param('fileId') fileId: string) {
    return this.files.getDownloadUrl(fileId);
  }

  @Get()
  listByIncident(
    @Query('organizationId') organizationId: string,
    @Query('incidentId') incidentId: string
  ) {
    return this.files.listByIncident(organizationId, incidentId);
  }

  @Delete(':fileId')
  softDelete(
    @Param('fileId') fileId: string,
    @Query('organizationId') organizationId: string
  ) {
    return this.files.softDelete(fileId, organizationId);
  }
}