const assert = require('node:assert/strict');
const test = require('node:test');
const { JwtService } = require('@nestjs/jwt');
const { AuthService } = require('../dist/auth/auth.service.js');
const { JwtStrategy } = require('../dist/auth/stratergies/jwt.strategy.js');
const { Prisma } = require('../generated/prisma');

process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-0123456789';

function fakePrisma(initialUsers = []) {
  const users = new Map(initialUsers.map((u) => [u.id, { ...u }]));
  const orgs = new Map([['org_existing', { id: 'org_existing', slug: 'acme' }]]);
  const prisma = {
    users,
    organization: {
      create: async ({ data }) => {
        if ([...orgs.values()].some((o) => o.slug === data.slug)) {
          throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x', meta: { target: ['slug'] } });
        }
        const org = { id: `org_${orgs.size + 1}`, ...data };
        orgs.set(org.id, org);
        return org;
      },
      upsert: async () => { throw new Error('register must never upsert an existing organization'); },
    },
    user: {
      findUnique: async ({ where }) => {
        const user = [...users.values()].find((u) => (where.id ? u.id === where.id : u.email === where.email));
        return user ? { ...user, organization: { suspendedAt: prisma.suspended?.has(user.organizationId) ? new Date() : null } } : null;
      },
      findUniqueOrThrow: async ({ where }) => users.get(where.id),
      create: async ({ data }) => {
        const user = { id: `user_${users.size + 1}`, isActive: true, deletedAt: null, tokenVersion: 0, ...data };
        users.set(user.id, user);
        return user;
      },
      updateMany: async ({ where, data }) => {
        const user = users.get(where.id);
        if (user && user.organizationId === where.organizationId) user.tokenVersion += data.tokenVersion.increment;
        return { count: user ? 1 : 0 };
      },
    },
    $transaction: async (fn) => fn(prisma),
  };
  return prisma;
}

const quietEmail = { sendOtp: async () => undefined };
const register = { email: 'Owner@Example.com', fullName: 'Owner', password: 'Password123', organizationName: 'Acme', organizationSlug: 'acme' };

test('registration with an existing organization slug is rejected instead of granting OWNER of that tenant', async () => {
  const service = new AuthService(fakePrisma(), new JwtService({}), quietEmail);
  await assert.rejects(service.register(register), (error) => error.status === 409 && /slug/.test(error.message));
});

test('registration creates a new organization, normalizes email, and issues an access + refresh pair', async () => {
  const prisma = fakePrisma();
  const service = new AuthService(prisma, new JwtService({}), quietEmail);
  const result = await service.register({ ...register, organizationSlug: 'new-org' });
  assert.equal(result.user.email, 'owner@example.com');
  assert.equal(result.user.role, 'OWNER');
  assert.notEqual(result.user.organizationId, 'org_existing');
  assert.ok(result.tokens.accessToken && result.tokens.refreshToken);
});

test('refresh rotates tokens and logout revokes every outstanding refresh token', async () => {
  const prisma = fakePrisma();
  const service = new AuthService(prisma, new JwtService({}), quietEmail);
  const { user, tokens } = await service.register({ ...register, organizationSlug: 'rotate-org' });
  const rotated = await service.refresh(tokens.refreshToken);
  assert.ok(rotated.tokens.accessToken);

  await service.logout({ sub: user.id, orgId: user.organizationId, email: user.email, role: user.role });
  await assert.rejects(service.refresh(tokens.refreshToken), /revoked/);
  await assert.rejects(service.refresh(rotated.tokens.refreshToken), /revoked/);
});

test('an access token cannot be used as a refresh token', async () => {
  const service = new AuthService(fakePrisma(), new JwtService({}), quietEmail);
  const { tokens } = await service.register({ ...register, organizationSlug: 'typ-org' });
  await assert.rejects(service.refresh(tokens.accessToken), /invalid refresh token/);
});

test('a deactivated user cannot refresh', async () => {
  const prisma = fakePrisma();
  const service = new AuthService(prisma, new JwtService({}), quietEmail);
  const { user, tokens } = await service.register({ ...register, organizationSlug: 'inactive-org' });
  prisma.users.get(user.id).isActive = false;
  await assert.rejects(service.refresh(tokens.refreshToken), /revoked/);
});

test('an admin cannot create an owner; created users are bound to the actor organization', async () => {
  const prisma = fakePrisma();
  const service = new AuthService(prisma, new JwtService({}), quietEmail);
  const admin = { sub: 'admin', orgId: 'org_a', email: 'a@x.io', role: 'ADMIN' };
  await assert.rejects(
    service.createUser(admin, { email: 'o@x.io', fullName: 'O', role: 'OWNER', initialPassword: 'Password123' }),
    (error) => error.status === 403,
  );
  const created = await service.createUser(admin, { email: 'R@X.io', fullName: 'R', role: 'RESPONDER', initialPassword: 'Password123' });
  assert.equal(prisma.users.get(created.id).organizationId, 'org_a');
  assert.equal(prisma.users.get(created.id).email, 'r@x.io');
});

test('login does not reveal whether an email exists', async () => {
  const service = new AuthService(fakePrisma(), new JwtService({}), quietEmail);
  await assert.rejects(service.login({ email: 'missing@x.io', password: 'Password123' }), /invalid credentials/);
});

test('JWT strategy rejects refresh tokens and identical access/refresh secrets', () => {
  const config = (values) => ({ get: (key) => values[key] });
  const strategy = new JwtStrategy(config({ JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'b' }));
  assert.throws(() => strategy.validate({ sub: 'u', typ: 'refresh' }), /invalid token type/);
  assert.deepEqual(strategy.validate({ sub: 'u' }), { sub: 'u' });
  assert.throws(() => new JwtStrategy(config({ JWT_ACCESS_SECRET: 'same', JWT_REFRESH_SECRET: 'same' })), /must differ/);
});


test('members of a suspended organization cannot sign in or refresh', async () => {
  const prisma = fakePrisma();
  const service = new AuthService(prisma, new JwtService({}), quietEmail);
  const { user, tokens } = await service.register({ ...register, organizationSlug: 'suspended-org' });
  prisma.suspended = new Set([user.organizationId]);
  await assert.rejects(service.login({ email: register.email, password: register.password }), (e) => e.status === 403 && /suspended/.test(e.message));
  await assert.rejects(service.refresh(tokens.refreshToken), /revoked/);
});

test('the platform claim is granted only to configured operator emails, and never in refresh tokens', async () => {
  process.env.PLATFORM_ADMIN_EMAILS = 'founder@example.com';
  try {
    const service = new AuthService(fakePrisma(), new JwtService({}), quietEmail);
    const op = await service.register({ ...register, email: 'Founder@Example.com', organizationSlug: 'op-org' });
    const decode = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
    assert.equal(op.user.platform, true);
    assert.equal(decode(op.tokens.accessToken).platform, true);
    assert.equal(decode(op.tokens.refreshToken).platform, undefined);
    const customer = await service.register({ ...register, email: 'customer@example.com', organizationSlug: 'cust-org' });
    assert.equal(decode(customer.tokens.accessToken).platform, undefined);
  } finally {
    delete process.env.PLATFORM_ADMIN_EMAILS;
  }
});
