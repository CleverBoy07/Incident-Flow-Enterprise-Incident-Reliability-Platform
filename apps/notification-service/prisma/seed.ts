import { PrismaClient, NotificationChannel, NotificationStatus } from '../generated/prisma';

const prisma = new PrismaClient();

async function main() {
  await prisma.notification.create({
    data: {
      organizationId: 'org_acme',
      recipientUserId: 'user_sre_1',
      channel: NotificationChannel.IN_APP,
      subject: 'Welcome to Incident Flow',
      message: 'Notification service seeded successfully.',
      status: NotificationStatus.SENT,
      sentAt: new Date(),
      providerMessageId: 'seed-msg-1'
    }
  });

  console.log('notification seed complete');
}

main().finally(() => prisma.$disconnect());