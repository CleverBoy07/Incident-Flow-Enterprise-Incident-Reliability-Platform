import { BadRequestException, HttpException, HttpStatus, Injectable, NotFoundException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { EntitlementClient, paymentRequiredMessage } from '@incident/shared';
import { FileStatus } from '../../generated/prisma';
import { Client as MinioClient } from 'minio';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { InitiateUploadDto } from './dto/initiate-upload.dto';
import { CompleteUploadDto } from './dto/complete-upload.dto';
import { MAX_UPLOAD_BYTES, checkUpload, normalizeContentType, sanitizeFileName } from './file-validation';
import type { Readable } from 'stream';

@Injectable()
export class FilesService implements OnModuleInit {
  private readonly bucket = process.env.MINIO_BUCKET ?? 'incident-files';
  private readonly signedExpiry = Number(process.env.SIGNED_URL_EXPIRY_SECONDS ?? 900);
  private client!: MinioClient;
  private entitlements: Pick<EntitlementClient, 'check'> = new EntitlementClient();

  private async requireEntitlement(organizationId: string) {
    const entitlement = await this.entitlements.check(organizationId);
    if (!entitlement.active) throw new HttpException(paymentRequiredMessage(entitlement.reason), HttpStatus.PAYMENT_REQUIRED);
  }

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

  /**
   * Server-proxied upload: bytes are validated here and only then written to
   * object storage, so stored metadata (type, size, etag) is never
   * client-asserted.
   */
  async upload(
    file: { originalname: string; mimetype?: string; buffer: Buffer } | undefined,
    organizationId: string,
    userId: string,
    incidentId?: string,
  ) {
    if (!file) throw new BadRequestException('multipart field "file" is required');
    await this.requireEntitlement(organizationId);
    const fileName = sanitizeFileName(file.originalname);
    const declared = normalizeContentType(file.mimetype, fileName);
    const check = checkUpload(file.buffer, declared);
    if (!check.ok) throw new BadRequestException(check.reason);
    if (incidentId !== undefined && !/^[A-Za-z0-9_-]{1,64}$/.test(incidentId)) {
      throw new BadRequestException('invalid incidentId');
    }

    const objectKey = `${organizationId}/${incidentId ?? 'unlinked'}/${randomUUID()}-${fileName.replace(/ /g, '_')}`;
    const uploaded = await this.client.putObject(this.bucket, objectKey, file.buffer, file.buffer.length, {
      'Content-Type': check.contentType,
    });

    return this.prisma.fileObject.create({
      data: {
        organizationId,
        incidentId: incidentId ?? null,
        uploadedByUserId: userId,
        fileName,
        objectKey,
        bucket: this.bucket,
        contentType: check.contentType,
        sizeBytes: file.buffer.length,
        etag: uploaded.etag,
        status: FileStatus.UPLOADED,
        uploadedAt: new Date(),
        metadata: {},
      },
      select: { id: true, fileName: true, contentType: true, sizeBytes: true, incidentId: true, createdAt: true, status: true },
    });
  }

  /** Streams an object through the service so storage is never exposed publicly. */
  async openContent(fileId: string, organizationId: string): Promise<{ file: { fileName: string; contentType: string; sizeBytes: number | null }; stream: Readable }> {
    const file = await this.prisma.fileObject.findFirst({
      where: { id: fileId, organizationId, deletedAt: null, status: FileStatus.UPLOADED },
    });
    if (!file) throw new NotFoundException('file not found');
    const stream = await this.client.getObject(file.bucket, file.objectKey);
    return { file, stream };
  }

  async initiateUpload(dto: InitiateUploadDto, organizationId: string, userId: string) {
    await this.requireEntitlement(organizationId);
    const sanitizedFileName = dto.fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectKey = `${organizationId}/${dto.incidentId ?? 'unlinked'}/${randomUUID()}-${sanitizedFileName}`;

    const file = await this.prisma.fileObject.create({
      data: {
        organizationId,
        incidentId: dto.incidentId ?? null,
        uploadedByUserId: userId,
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

  async completeUpload(dto: CompleteUploadDto, organizationId: string) {
    const file = await this.prisma.fileObject.findFirst({ where: { id: dto.fileId, organizationId } });
    if (!file || file.deletedAt) throw new NotFoundException('file record not found');
    if (file.status !== FileStatus.INITIATED) throw new BadRequestException('file is not in INITIATED state');

    // Trust the object store, not the client: the object must exist and its
    // real size must be within limits.
    let stat: { size: number; etag: string };
    try {
      stat = await this.client.statObject(file.bucket, file.objectKey);
    } catch {
      throw new BadRequestException('uploaded object was not found in storage');
    }
    if (stat.size <= 0 || stat.size > MAX_UPLOAD_BYTES) {
      await this.client.removeObject(file.bucket, file.objectKey).catch(() => undefined);
      throw new BadRequestException('uploaded object size is outside the allowed range');
    }

    await this.prisma.fileObject.update({
      where: { id: file.id },
      data: {
        etag: stat.etag,
        sizeBytes: stat.size,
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

  async getDownloadUrl(fileId: string, organizationId: string) {
    const file = await this.prisma.fileObject.findFirst({ where: { id: fileId, organizationId } });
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

  async listByIncident(organizationId: string, incidentId?: string) {
    return this.prisma.fileObject.findMany({
      where: {
        organizationId,
        ...(incidentId ? { incidentId } : {}),
        deletedAt: null,
        status: FileStatus.UPLOADED
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, fileName: true, contentType: true, sizeBytes: true, incidentId: true, uploadedByUserId: true, createdAt: true, status: true }
    });
  }

  async softDelete(fileId: string, organizationId: string) {
    const file = await this.prisma.fileObject.findFirst({
      where: { id: fileId, organizationId, deletedAt: null }
    });
    if (!file) throw new NotFoundException('file not found');

    const aiUrl = process.env.AI_SERVICE_BASE_URL?.replace(/\/$/, '');
    const token = process.env.AI_SERVICE_TOKEN;
    // Without the shared AI token the AI service cannot read files, so nothing
    // can have been indexed and there is no knowledge to invalidate. When it is
    // configured, invalidation must succeed before the file disappears.
    if (aiUrl && token) {
      try {
        const response = await fetch(`${aiUrl}/knowledge/internal/files/${encodeURIComponent(file.id)}/deleted`, { method: 'POST', headers: { 'x-ai-service-token': token, 'x-organization-id': organizationId }, signal: AbortSignal.timeout(5_000) });
        if (!response.ok) throw new Error('knowledge invalidation rejected');
      } catch { throw new ServiceUnavailableException('knowledge index invalidation failed; file was not deleted'); }
    }

    await this.prisma.fileObject.update({
      where: { id: file.id },
      data: { deletedAt: new Date(), status: FileStatus.DELETED }
    });

    return { success: true };
  }

  /** Private AI-only read path; it never returns an object URL or credentials. */
  async getAiTextContent(fileId: string, organizationId: string) {
    const file = await this.prisma.fileObject.findFirst({ where: { id: fileId, organizationId, status: FileStatus.UPLOADED, deletedAt: null } });
    if (!file) throw new NotFoundException('file not found');
    if (!/^text\/(plain|markdown)|application\/(json|yaml|x-yaml)$/i.test(file.contentType)) throw new BadRequestException('only text knowledge documents are supported');
    const maxBytes = Number(process.env.AI_RAG_MAX_DOCUMENT_BYTES ?? 1_000_000);
    if (file.sizeBytes && file.sizeBytes > maxBytes) throw new BadRequestException('file exceeds knowledge document size limit');
    const stream = await this.client.getObject(file.bucket, file.objectKey);
    const buffers: Buffer[] = [];
    let size = 0;
    for await (const part of stream) {
      const buffer = Buffer.from(part);
      size += buffer.length;
      if (size > maxBytes) throw new BadRequestException('file exceeds knowledge document size limit');
      buffers.push(buffer);
    }
    return { fileId: file.id, title: file.fileName, contentType: file.contentType, updatedAt: file.uploadedAt?.toISOString() ?? file.createdAt.toISOString(), content: Buffer.concat(buffers).toString('utf8') };
  }
}
