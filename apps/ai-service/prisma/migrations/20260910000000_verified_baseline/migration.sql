-- Reconstructed verified AI base schema. The following migrations add phase 3,
-- phase 4, and phase 7 objects; do not reorder or edit those migration files.
CREATE TYPE "InvestigationStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED');

CREATE TABLE "Investigation" (
    "id" TEXT NOT NULL, "organizationId" TEXT NOT NULL, "incidentId" TEXT NOT NULL,
    "status" "InvestigationStatus" NOT NULL DEFAULT 'QUEUED', "provider" TEXT,
    "model" TEXT, "rootCause" TEXT, "confidence" DOUBLE PRECISION, "summary" TEXT,
    "errorMessage" TEXT, "startedAt" TIMESTAMP(3), "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Investigation_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Hypothesis" (
    "id" TEXT NOT NULL, "investigationId" TEXT NOT NULL, "statement" TEXT NOT NULL,
    "confidence" DOUBLE PRECISION, "rank" INTEGER NOT NULL,
    CONSTRAINT "Hypothesis_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Evidence" (
    "id" TEXT NOT NULL, "investigationId" TEXT NOT NULL, "sourceType" TEXT NOT NULL,
    "sourceId" TEXT, "summary" TEXT NOT NULL, "metadata" JSONB,
    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ToolCall" (
    "id" TEXT NOT NULL, "investigationId" TEXT NOT NULL, "toolName" TEXT NOT NULL,
    "status" TEXT NOT NULL, "input" JSONB, "output" JSONB, "errorMessage" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "completedAt" TIMESTAMP(3),
    CONSTRAINT "ToolCall_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "Recommendation" (
    "id" TEXT NOT NULL, "investigationId" TEXT NOT NULL, "action" TEXT NOT NULL,
    "rationale" TEXT NOT NULL, "riskLevel" TEXT NOT NULL,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "Recommendation_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "EventCheckpoint" (
    "id" TEXT NOT NULL, "eventId" TEXT NOT NULL, "eventType" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventCheckpoint_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Investigation_organizationId_status_createdAt_idx" ON "Investigation"("organizationId", "status", "createdAt");
CREATE UNIQUE INDEX "Investigation_organizationId_incidentId_key" ON "Investigation"("organizationId", "incidentId");
CREATE INDEX "Hypothesis_investigationId_rank_idx" ON "Hypothesis"("investigationId", "rank");
CREATE INDEX "Evidence_investigationId_idx" ON "Evidence"("investigationId");
CREATE INDEX "ToolCall_investigationId_startedAt_idx" ON "ToolCall"("investigationId", "startedAt");
CREATE INDEX "Recommendation_investigationId_idx" ON "Recommendation"("investigationId");
CREATE UNIQUE INDEX "EventCheckpoint_eventId_key" ON "EventCheckpoint"("eventId");
CREATE INDEX "EventCheckpoint_eventType_processedAt_idx" ON "EventCheckpoint"("eventType", "processedAt");
ALTER TABLE "Hypothesis" ADD CONSTRAINT "Hypothesis_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ToolCall" ADD CONSTRAINT "ToolCall_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_investigationId_fkey" FOREIGN KEY ("investigationId") REFERENCES "Investigation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
