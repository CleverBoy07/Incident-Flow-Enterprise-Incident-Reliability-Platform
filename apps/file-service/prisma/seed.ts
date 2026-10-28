import { PrismaClient, FileStatus } from '../generated/prisma';

const prisma = new PrismaClient();

async function main() {
  await prisma.fileObject.create({
    data: {
      organizationId: 'org_acme',
      incidentId: 'seed_incident_1',
      uploadedByUserId: 'user_admin_acme',
      fileName: 'seed-log.txt',
      objectKey: 'org_acme/seed_incident_1/seed-log.txt',
      bucket: 'incident-files',
      contentType: 'text/plain',
      sizeBytes: 128,
      etag: 'seed-etag',
      status: FileStatus.UPLOADED,
      uploadedAt: new Date(),
      metadata: { seeded: true }
    }
  });

  console.log('file service seed complete');
}

main().finally(() => prisma.$disconnect());