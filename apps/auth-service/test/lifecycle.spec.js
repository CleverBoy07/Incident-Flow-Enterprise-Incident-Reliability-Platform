const assert = require('node:assert/strict');
const test = require('node:test');
const { createHash } = require('node:crypto');
const { AccountLifecycleService } = require('../dist/auth/account-lifecycle.service.js');

const sha = (t) => createHash('sha256').update(t).digest('hex');
const owner = { sub: 'owner', orgId: 'org_a', role: 'OWNER', email: 'o@a.test' };

function fixture() {
  const state = { users: new Map(), invitations: new Map(), resets: new Map(), orgs: new Map([['org_a', { id: 'org_a', name: 'Acme', suspendedAt: null }]]), sent: [], sessions: [] };
  const match = (row, where) => Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && 'gt' in v) return row[k] > v.gt;
    return row[k] === v;
  });
  const prisma = {
    user: {
      findUnique: async ({ where }) => [...state.users.values()].find((u) => u.email === where.email) ?? null,
      create: async ({ data }) => { const u = { id: `u${state.users.size + 1}`, isActive: true, deletedAt: null, tokenVersion: 0, ...data }; state.users.set(u.id, u); return u; },
      update: async ({ where, data }) => { const u = state.users.get(where.id); u.passwordHash = data.passwordHash; u.tokenVersion += data.tokenVersion.increment; return u; },
    },
    organization: { findUnique: async ({ where }) => state.orgs.get(where.id) ?? null },
    invitation: {
      create: async ({ data }) => { const i = { id: `i${state.invitations.size + 1}`, acceptedAt: null, revokedAt: null, ...data }; state.invitations.set(i.id, i); return i; },
      findUnique: async ({ where }) => [...state.invitations.values()].find((i) => i.tokenHash === where.tokenHash) ?? null,
      updateMany: async ({ where, data }) => { let count = 0; for (const i of state.invitations.values()) if (match(i, where)) { Object.assign(i, data); count++; } return { count }; },
      findMany: async () => [...state.invitations.values()],
    },
    passwordResetToken: {
      create: async ({ data }) => { const r = { id: `r${state.resets.size + 1}`, usedAt: null, ...data }; state.resets.set(r.id, r); return r; },
      findUnique: async ({ where }) => [...state.resets.values()].find((r) => r.tokenHash === where.tokenHash) ?? null,
      updateMany: async ({ where, data }) => { let count = 0; for (const r of state.resets.values()) if (match(r, where)) { Object.assign(r, data); count++; } return { count }; },
    },
    $transaction: async (fn) => fn(prisma),
  };
  const mailer = { send: async (to, subject, text) => { state.sent.push({ to, subject, text }); return state.smtp ?? false; } };
  const auth = { issueSession: async (userId) => { state.sessions.push(userId); return { user: { id: userId }, tokens: { accessToken: 'a', refreshToken: 'r' } }; } };
  return { service: new AccountLifecycleService(prisma, mailer, auth), state };
}

const tokenFrom = (url) => new URL(url).searchParams.get('token');

test('invite stores only a hash, returns the link to the inviter, and an admin cannot invite an owner', async () => {
  const { service, state } = fixture();
  await assert.rejects(service.invite({ ...owner, role: 'ADMIN' }, { email: 'x@a.test', role: 'OWNER' }), (e) => e.status === 403);
  const inv = await service.invite(owner, { email: 'New@A.test', role: 'RESPONDER' });
  const token = tokenFrom(inv.inviteUrl);
  assert.equal(inv.email, 'new@a.test');
  assert.equal(inv.emailSent, false, 'reports truthfully when SMTP is not configured');
  const stored = [...state.invitations.values()][0];
  assert.equal(stored.tokenHash, sha(token));
  assert.ok(!JSON.stringify(stored).includes(token), 'plaintext token is never stored');
});

test('accepting an invitation creates the user in the inviting organization exactly once', async () => {
  const { service, state } = fixture();
  const inv = await service.invite(owner, { email: 'r@a.test', role: 'RESPONDER' });
  const token = tokenFrom(inv.inviteUrl);
  assert.deepEqual(await service.lookupInvitation(token), { email: 'r@a.test', role: 'RESPONDER', organizationName: 'Acme' });
  await service.acceptInvitation({ token, fullName: 'R', password: 'Password123' });
  const user = [...state.users.values()][0];
  assert.deepEqual([user.organizationId, user.role, user.email], ['org_a', 'RESPONDER', 'r@a.test']);
  await assert.rejects(service.acceptInvitation({ token, fullName: 'R', password: 'Password123' }), /invalid or has expired/);
});

test('expired, revoked, and unknown invitation tokens are rejected', async () => {
  const { service, state } = fixture();
  const inv = await service.invite(owner, { email: 'e@a.test', role: 'VIEWER' });
  const token = tokenFrom(inv.inviteUrl);
  [...state.invitations.values()][0].expiresAt = new Date(Date.now() - 1000);
  await assert.rejects(service.lookupInvitation(token), /expired/);
  await assert.rejects(service.lookupInvitation('x'.repeat(43)), /invalid/);
  const again = await service.invite(owner, { email: 'v@a.test', role: 'VIEWER' });
  await service.revokeInvitation(owner, again.id);
  await assert.rejects(service.lookupInvitation(tokenFrom(again.inviteUrl)), /invalid/);
});

test('password reset never reveals whether an account exists', async () => {
  const { service, state } = fixture();
  assert.deepEqual(await service.requestPasswordReset('nobody@a.test'), { accepted: true });
  assert.equal(state.sent.length, 0);
  assert.equal(state.resets.size, 0);
});

test('password reset is single-use, expires, and signs out existing sessions', async () => {
  const { service, state } = fixture();
  state.users.set('u1', { id: 'u1', email: 'p@a.test', isActive: true, deletedAt: null, tokenVersion: 3, passwordHash: 'old' });
  await service.requestPasswordReset('P@a.test');
  const token = tokenFrom(state.sent[0].text.match(/https?:\/\/\S+/)[0]);
  assert.equal([...state.resets.values()][0].tokenHash, sha(token));
  await service.resetPassword(token, 'NewPassword123');
  assert.notEqual(state.users.get('u1').passwordHash, 'old');
  assert.equal(state.users.get('u1').tokenVersion, 4);
  await assert.rejects(service.resetPassword(token, 'NewPassword123'), /invalid or has expired/);

  await service.requestPasswordReset('p@a.test');
  const second = tokenFrom(state.sent[1].text.match(/https?:\/\/\S+/)[0]);
  [...state.resets.values()].at(-1).expiresAt = new Date(Date.now() - 1);
  await assert.rejects(service.resetPassword(second, 'NewPassword123'), /expired/);
});

test('platform organization listing accepts absent or malformed paging params instead of failing', async () => {
  const { PlatformController } = require('../dist/auth/account.controller.js');
  let input;
  const controller = new PlatformController({ platformOrganizations: async (i) => { input = i; return { items: [] }; } });
  await controller.organizations(undefined, undefined, undefined);
  assert.deepEqual(input, { search: undefined, page: undefined, limit: undefined });
  await controller.organizations('acme', '2', 'abc');
  assert.deepEqual(input, { search: 'acme', page: 2, limit: undefined });
});
