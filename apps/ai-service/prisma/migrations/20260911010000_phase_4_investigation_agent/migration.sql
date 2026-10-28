CREATE TYPE "HypothesisStatus" AS ENUM ('OPEN', 'SUPPORTED', 'REFUTED', 'INCONCLUSIVE');
ALTER TYPE "InvestigationStatus" ADD VALUE IF NOT EXISTS 'INSUFFICIENT_EVIDENCE';
ALTER TYPE "InvestigationStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
ALTER TABLE "Hypothesis" ADD COLUMN "description" TEXT;
ALTER TABLE "Hypothesis" ADD COLUMN "status" "HypothesisStatus" NOT NULL DEFAULT 'OPEN';
ALTER TABLE "Hypothesis" ADD COLUMN "supportingEvidence" JSONB;
ALTER TABLE "Hypothesis" ADD COLUMN "contradictingEvidence" JSONB;
