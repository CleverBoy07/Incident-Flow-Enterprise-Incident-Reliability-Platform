import { BadRequestException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { FileStatus } from '@prisma/client';
import { Client as MinioClient } from 'minio';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';

@Injectable()
export class FilesService implements OnModuleInit {
  private readonly bucket = process.env.MINIO_BUCKET ?? 'incident-files';
  private readonly signedExpiry = Number(process.env.SIGNED_URL_EXPIRY_SECONDS ?? 900);
  private client!: MinioClient;

  async onModuleInit() {
    this.client = new MinioClient({
      endPoint: process.env.MINIO_ENDPOINT ?? 'localhost',
      port: Number(process.env.MINIO_PORT ?? 9000),
      useSSL: (process.env.MINIO_USE_SSL ?? 'false') === 'true',
      accessKey: process.env.MINIO_ACCESS_KEY ?? 'minioadmin',
      secretKey: process.env.MINIO_SECRET_KEY ?? 'minioadmin'
    });

    const exists = await this.client.bucketExists(this.bucket);
    if (!exists) {
      await this.client.makeBucket(this.bucket, 'us-east-1');
    }
  }

  constructor(private readonly prisma: PrismaService) {}

  async initiateUpload(dto: InitiateUploadDto) {
    const sanitizedFileName = dto.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectKey = `${dto.organizationId}/${dto.incidentId ?? 'unlinked'}/${randomUUID()}-${sanitizedFileName}`;

    const file = await this.prisma.fileObject.create({
      data: {
        organizationId: dto.organizationId,
        incidentId: dto.incidentId ?? null,
        uploadedByUserId: dto.uploadedByUserId,
        fileName: dto.fileName,
        objectKey,
        bucket: this.bucket,
        contentType: dto.contentType,
        sizeBytes: dto.expectedSizeBytes ?? null,
        status: FileStatus.INITIATED,
        metadata: {}
      }
    });

    const uploadUrl = await this.client.presignedPutObject(
      this.bucket,
      objectKey,
      this.signedExpiry
    );

    return {
      fileId: file.id,
      bucket: this.bucket,
      objectKey,
      uploadUrl,
      expiresInSeconds: this.signedExpiry
    };
  }

  async completeUpload(dto: CompleteUploadDto) {
    const file = await this.prisma.fileObject.findUnique({ where: { id: dto.fileId } });
    if (!file || file.deletedAt) throw new NotFoundException('file record not found');
    if (file.status !== FileStatus.INITIATED) throw new BadRequestException('file is not in INITIATED state');

    await this.prisma.fileObject.update({
      where: { id: file.id },
      data: {
        etag: dto.etag,
        sizeBytes: dto.sizeBytes,
        status: FileStatus.UPLOADED,
        uploadedAt: new Date(),
        metadata: {
          ...(file.metadata as Record<string, unknown> | null ?? {}),
          checksum: dto.checksum ?? null
        }
      }
    });

    return { success: true, fileId: file.id, status: FileStatus.UPLOADED };
  }

  async getDownloadUrl(fileId: string) {
    const file = await this.prisma.fileObject.findUnique({ where: { id: fileId } });
    if (!file || file.deletedAt) throw new NotFoundException('file not found');
    if (file.status !== FileStatus.UPLOADED) throw new BadRequestException('file not uploaded yet');

    const downloadUrl = await this.client.presignedGetObject(
      file.bucket,
      file.objectKey,
      this.signedExpiry
    );

    return {
      fileId: file.id,
      fileName: file.fileName,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      downloadUrl,
      expiresInSeconds: this.signedExpiry
    };
  }

  async listByIncident(organizationId: string, incidentId: string) {
    return this.prisma.fileObject.findMany({
      where: {
        organizationId,
        incidentId,
        deletedAt: null,
        status: FileStatus.UPLOADED
      },
      orderBy: { createdAt: 'desc' }
    });
  }

  async softDelete(fileId: string, organizationId: string) {
    const file = await this.prisma.fileObject.findFirst({
      where: { id: fileId, organizationId, deletedAt: null }
    });
    if (!file) throw new NotFoundException('file not found');

    await this.prisma.fileObject.update({
      where: { id: file.id },
      data: { deletedAt: new Date(), status: FileStatus.DELETED }
    });

    return { success: true };
  }
}