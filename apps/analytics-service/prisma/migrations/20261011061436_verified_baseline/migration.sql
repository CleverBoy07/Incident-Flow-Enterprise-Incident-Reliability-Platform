-- CreateEnum
CREATE TYPE "IncidentSeverity" AS ENUM ('SEV1', 'SEV2', 'SEV3', 'SEV4');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATED', 'RESOLVED', 'CLOSED');

-- CreateTable
CREATE TABLE "IncidentProjection" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "severity" "IncidentSeverity" NOT NULL,
    "status" "IncidentStatus" NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAtEvent" TIMESTAMP(3) NOT NULL,
    "acknowledgedAt" TIMESTAMP(3),
    "mitigatedAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IncidentProjection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IncidentMetric" (
    "incidentId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "mttaMinutes" INTEGER,
    "mttrMinutes" INTEGER,
    "timeToMitigate" INTEGER,
    "breachedSla" BOOLEAN NOT NULL DEFAULT false,
    "slaTargetMin" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "IncidentMetric_pkey" PRIMARY KEY ("incidentId")
);

-- CreateTable
CREATE TABLE "DailyAggregate" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "incidentsCreated" INTEGER NOT NULL DEFAULT 0,
    "incidentsResolved" INTEGER NOT NULL DEFAULT 0,
    "sev1Count" INTEGER NOT NULL DEFAULT 0,
    "sev2Count" INTEGER NOT NULL DEFAULT 0,
    "sev3Count" INTEGER NOT NULL DEFAULT 0,
    "sev4Count" INTEGER NOT NULL DEFAULT 0,
    "avgMttaMinutes" DOUBLE PRECISION,
    "avgMttrMinutes" DOUBLE PRECISION,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DailyAggregate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventCheckpoint" (
    "id" TEXT NOT NULL,
    "consumerName" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventCheckpoint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IncidentProjection_organizationId_status_severity_idx" ON "IncidentProjection"("organizationId", "status", "severity");

-- CreateIndex
CREATE INDEX "IncidentProjection_organizationId_createdAtEvent_idx" ON "IncidentProjection"("organizationId", "createdAtEvent");

-- CreateIndex
CREATE INDEX "IncidentMetric_organizationId_breachedSla_idx" ON "IncidentMetric"("organizationId", "breachedSla");

-- CreateIndex
CREATE INDEX "DailyAggregate_organizationId_date_idx" ON "DailyAggregate"("organizationId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "DailyAggregate_organizationId_date_key" ON "DailyAggregate"("organizationId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "EventCheckpoint_eventId_key" ON "EventCheckpoint"("eventId");

-- CreateIndex
CREATE INDEX "EventCheckpoint_consumerName_processedAt_idx" ON "EventCheckpoint"("consumerName", "processedAt");

-- AddForeignKey
ALTER TABLE "IncidentMetric" ADD CONSTRAINT "IncidentMetric_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "IncidentProjection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
