import { PrismaClient, IncidentSeverity, IncidentStatus } from '../generated/prisma';

const prisma = new PrismaClient();

async function main() {
  const service = await prisma.service.upsert({
    where: {
      organizationId_slug: {
        organizationId: 'org_acme',
        slug: 'payments-api',
      },
    },
    update: {},
    create: {
      organizationId: 'org_acme',
      name: 'Payments API',
      slug: 'payments-api',
      description: 'Core payment processing service',
    },
  });

  const incident = await prisma.incident.create({
    data: {
      organizationId: 'org_acme',
      serviceId: service.id,
      title: 'Elevated 5xx errors in payments-api',
      description: 'Payment authorization endpoint returning intermittent 502 responses.',
      severity: IncidentSeverity.SEV2,
      status: IncidentStatus.OPEN,
      createdByUserId: 'user_admin_acme',
      responders: {
        create: [{ userId: 'user_sre_1' }, { userId: 'user_sre_2' }],
      },
      activityLogs: {
        create: {
          actorUserId: 'user_admin_acme',
          action: 'INCIDENT_CREATED',
          metadata: { source: 'seed' },
        },
      },
    },
  });

  console.log('Incident service seed complete:', { service: service.slug, incident: incident.id });
}

main()
  .catch((e) => {
    console.error('Seed failed', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });