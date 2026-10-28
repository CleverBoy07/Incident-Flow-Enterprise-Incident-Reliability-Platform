-- Phase 3: preserve per-call correlation and timing in the existing audit table.
ALTER TABLE "ToolCall" ADD COLUMN "correlationId" TEXT;
ALTER TABLE "ToolCall" ADD COLUMN "durationMs" INTEGER;
CREATE INDEX "ToolCall_correlationId_idx" ON "ToolCall"("correlationId");
