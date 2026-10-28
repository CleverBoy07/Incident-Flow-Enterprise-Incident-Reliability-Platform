import { PrismaClient } from '../generated/prisma';

const prisma = new PrismaClient();

async function main() {
  await prisma.auditLog.create({
    data: {
      eventId: 'seed-audit-event-1',
      organizationId: 'org_acme',
      actorUserId: 'user_admin_acme',
      action: 'SYSTEM_SEEDED',
      entityType: 'system',
      entityId: 'incident-flow',
      metadata: { message: 'Audit service seeded successfully' },
      sourceEvent: 'seed.init',
      occurredAt: new Date()
    }
  });

  console.log('audit seed complete');
}

main().finally(() => prisma.$disconnect());