CREATE TYPE "KnowledgeDocumentType" AS ENUM ('RUNBOOK', 'POSTMORTEM', 'SERVICE_DOCUMENTATION', 'ARCHITECTURE', 'INCIDENT_HISTORY', 'TROUBLESHOOTING', 'OTHER');
CREATE TYPE "KnowledgeDocumentStatus" AS ENUM ('INDEXED', 'PENDING_EMBEDDING', 'DELETED');

CREATE TABLE "KnowledgeDocument" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "fileId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "documentType" "KnowledgeDocumentType" NOT NULL,
  "service" TEXT,
  "contentHash" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "status" "KnowledgeDocumentStatus" NOT NULL DEFAULT 'PENDING_EMBEDDING',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "KnowledgeDocument_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "KnowledgeDocument_fileId_key" ON "KnowledgeDocument"("fileId");
CREATE INDEX "KnowledgeDocument_organizationId_status_updatedAt_idx" ON "KnowledgeDocument"("organizationId", "status", "updatedAt");
CREATE INDEX "KnowledgeDocument_organizationId_documentType_service_idx" ON "KnowledgeDocument"("organizationId", "documentType", "service");

CREATE TABLE "KnowledgeChunk" (
  "id" TEXT NOT NULL,
  "documentId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "ordinal" INTEGER NOT NULL,
  "contentHash" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "embedding" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "KnowledgeChunk_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "KnowledgeChunk_documentId_ordinal_key" ON "KnowledgeChunk"("documentId", "ordinal");
CREATE INDEX "KnowledgeChunk_organizationId_documentId_idx" ON "KnowledgeChunk"("organizationId", "documentId");
ALTER TABLE "KnowledgeChunk" ADD CONSTRAINT "KnowledgeChunk_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "KnowledgeDocument"("id") ON DELETE CASCADE ON UPDATE CASCADE;
