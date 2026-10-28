import { PrismaClient, UserRole } from '../generated/prisma';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

async function main() {
  const org = await prisma.organization.upsert({
    where: { slug: 'acme' },
    update: {},
    create: {
      name: 'Acme Corp',
      slug: 'acme',
    },
  });

  const passwordHash = await argon2.hash('Admin@12345');

  const admin = await prisma.user.upsert({
    where: { email: 'admin@acme.com' },
    update: {},
    create: {
      email: 'admin@acme.com',
      passwordHash,
      fullName: 'Acme Admin',
      role: UserRole.OWNER,
      organizationId: org.id,
    },
  });

  const team = await prisma.team.create({
    data: {
      name: 'Core SRE',
      organizationId: org.id,
      members: {
        create: [{ userId: admin.id }],
      },
    },
  });

  console.log('Seed complete:', { org: org.slug, admin: admin.email, team: team.name });
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });