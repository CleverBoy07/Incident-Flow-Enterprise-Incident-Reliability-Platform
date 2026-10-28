import { PrismaClient, IncidentSeverity, IncidentStatus } from '../generated/prisma';

const prisma = new PrismaClient();

async function main() {
  const incidentId = 'seed_incident_1';
  await prisma.incidentProjection.upsert({
    where: { id: incidentId },
    update: {},
    create: {
      id: incidentId,
      organizationId: 'org_acme',
      title: 'Seed incident for analytics',
      severity: IncidentSeverity.SEV3,
      status: IncidentStatus.RESOLVED,
      createdByUserId: 'user_admin_acme',
      createdAtEvent: new Date(Date.now() - 1000 * 60 * 120),
      acknowledgedAt: new Date(Date.now() - 1000 * 60 * 110),
      resolvedAt: new Date(Date.now() - 1000 * 60 * 30)
    }
  });

  await prisma.incidentMetric.upsert({
    where: { incidentId },
    update: {},
    create: {
      incidentId,
      organizationId: 'org_acme',
      mttaMinutes: 10,
      mttrMinutes: 90,
      timeToMitigate: 60,
      breachedSla: false,
      slaTargetMin: 120
    }
  });

  console.log('analytics seed complete');
}

main().finally(() => prisma.$disconnect());