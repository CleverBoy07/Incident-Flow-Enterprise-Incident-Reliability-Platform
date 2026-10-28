/**
 * End-to-end journey against a running stack through the public edge.
 *   BASE_URL=http://localhost:8088 node tests/e2e/journey.mjs
 * Creates two throwaway organizations with random slugs. Use only against
 * local/disposable environments.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';

const require = createRequire(new URL('../../apps/frontend/package.json', import.meta.url));
const { io } = require('socket.io-client');

const BASE = process.env.BASE_URL ?? 'http://localhost';
const run = randomUUID().slice(0, 8);
const results = [];
const step = async (name, fn) => {
  try {
    await fn();
    results.push(['PASS', name]);
    console.log(`PASS  ${name}`);
  } catch (error) {
    results.push(['FAIL', name]);
    console.log(`FAIL  ${name}\n      ${error.message}`);
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, path, { token, body, headers = {}, raw = false } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.authorization = `Bearer ${token}`;
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`${BASE}${path}`, init);
  if (raw) return res;
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : undefined; } catch { json = text; }
  return { status: res.status, body: json, headers: res.headers };
}
async function eventually(fn, timeoutMs = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    try { return await fn(); } catch (e) { last = e; await sleep(300); }
  }
  throw last;
}

const pw = 'Str0ngPassw0rd!';
const ctx = {};

await step('edge serves the branded SPA with security headers', async () => {
  const res = await call('GET', '/', { raw: true });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /IncidentFlow/);
  assert.match(html, /Chaitanya Batole/);
  assert.match(res.headers.get('content-security-policy') ?? '', /default-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  const deep = await call('GET', '/app/incidents/anything', { raw: true });
  assert.equal(deep.status, 200, 'SPA deep links fall back to index.html');
});

await step('register two independent organizations', async () => {
  for (const key of ['a', 'b']) {
    const r = await call('POST', '/auth/register', { body: { email: `owner-${key}-${run}@example.test`, fullName: `Owner ${key.toUpperCase()}`, password: pw, organizationName: `Org ${key} ${run}`, organizationSlug: `org-${key}-${run}` } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    ctx[key] = { token: r.body.tokens.accessToken, refresh: r.body.tokens.refreshToken, user: r.body.user };
  }
  assert.notEqual(ctx.a.user.organizationId, ctx.b.user.organizationId);
});

await step('SECURITY: registering with an existing org slug cannot join that tenant', async () => {
  const r = await call('POST', '/auth/register', { body: { email: `attacker-${run}@example.test`, fullName: 'Attacker', password: pw, organizationName: 'x', organizationSlug: `org-a-${run}` } });
  assert.equal(r.status, 409);
});

await step('login, /auth/me, and refresh-token rotation', async () => {
  const login = await call('POST', '/auth/login', { body: { email: `OWNER-A-${run}@example.test`, password: pw } });
  assert.equal(login.status, 200, 'email is case-insensitive');
  const me = await call('GET', '/auth/me', { token: ctx.a.token });
  assert.equal(me.body.organization.slug, `org-a-${run}`);
  const refreshed = await call('POST', '/auth/refresh', { body: { refreshToken: ctx.a.refresh } });
  assert.equal(refreshed.status, 200);
  assert.ok(refreshed.body.tokens.accessToken);
  const wrongType = await call('POST', '/auth/refresh', { body: { refreshToken: ctx.a.token } });
  assert.equal(wrongType.status, 401, 'access token is not a refresh token');
});

let socketA, socketB;
const seenA = [], seenB = [];
await step('realtime: authenticated sockets join only their tenant room; anonymous is rejected', async () => {
  const connect = (token) => new Promise((resolve, reject) => {
    const s = io(`${BASE}/incidents`, { path: '/socket.io', auth: { token }, transports: ['websocket'], reconnection: false });
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  socketA = await connect(ctx.a.token);
  socketB = await connect(ctx.b.token);
  socketA.on('incident.created', (p) => seenA.push(p.id));
  socketB.on('incident.created', (p) => seenB.push(p.id));
  await assert.rejects(connect('not-a-token'), /unauthorized/);
});

await step('owner registers a service; viewers of another tenant cannot see it', async () => {
  const r = await call('POST', '/services', { token: ctx.a.token, body: { name: 'Checkout API', slug: 'checkout-api' } });
  assert.equal(r.status, 201);
  ctx.serviceId = r.body.id;
  const other = await call('GET', '/services', { token: ctx.b.token });
  assert.deepEqual(other.body, []);
});

await step('declare incident; same idempotency key replays the same incident', async () => {
  const key = `e2e-${run}-create`;
  const body = { title: 'Checkout 5xx spike', description: 'Error rate above 5% for checkout requests.', severity: 'SEV2', serviceId: ctx.serviceId };
  const first = await call('POST', '/incidents', { token: ctx.a.token, body, headers: { 'x-idempotency-key': key } });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const again = await call('POST', '/incidents', { token: ctx.a.token, body, headers: { 'x-idempotency-key': key } });
  assert.equal(again.body.id, first.body.id);
  ctx.incidentId = first.body.id;
  const list = await call('GET', '/incidents?limit=50', { token: ctx.a.token });
  assert.equal(list.body.items.filter((i) => i.title === 'Checkout 5xx spike').length, 1);
});

await step('SECURITY: another tenant reusing the idempotency key does not get tenant A\'s incident', async () => {
  const r = await call('POST', '/incidents', { token: ctx.b.token, body: { title: 'Checkout 5xx spike', description: 'Error rate above 5% for checkout requests.', severity: 'SEV2', serviceId: ctx.serviceId }, headers: { 'x-idempotency-key': `e2e-${run}-create` } });
  assert.equal(r.status, 404, 'B cannot use A\'s service and must not receive A\'s cached incident');
  assert.ok(!JSON.stringify(r.body).includes(ctx.incidentId));
});

await step('realtime delivered the creation to tenant A only', async () => {
  await eventually(async () => assert.ok(seenA.includes(ctx.incidentId)));
  assert.equal(seenB.length, 0);
});

await step('SECURITY: cross-tenant read/update/comment are all 404', async () => {
  for (const [m, p, body] of [['GET', `/incidents/${ctx.incidentId}`], ['PATCH', `/incidents/${ctx.incidentId}/status`, { status: 'ACKNOWLEDGED' }], ['POST', `/incidents/${ctx.incidentId}/comments`, { message: 'hi' }]]) {
    const r = await call(m, p, { token: ctx.b.token, body });
    assert.equal(r.status, 404, `${m} ${p}`);
  }
});

await step('lifecycle state machine: invalid moves rejected, valid path succeeds, CLOSED is terminal', async () => {
  const bad = await call('PATCH', `/incidents/${ctx.incidentId}/status`, { token: ctx.a.token, body: { status: 'CLOSED' } });
  assert.equal(bad.status, 400);
  for (const status of ['ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATED', 'RESOLVED']) {
    const r = await call('PATCH', `/incidents/${ctx.incidentId}/status`, { token: ctx.a.token, body: { status, note: `to ${status}` } });
    assert.equal(r.status, 200, `${status}: ${JSON.stringify(r.body)}`);
  }
  const c = await call('POST', `/incidents/${ctx.incidentId}/comments`, { token: ctx.a.token, body: { message: 'Rolled back release 4.2.1' } });
  assert.equal(c.status, 201);
  assert.equal((await call('PATCH', `/incidents/${ctx.incidentId}/status`, { token: ctx.a.token, body: { status: 'CLOSED' } })).status, 200);
  assert.equal((await call('PATCH', `/incidents/${ctx.incidentId}/status`, { token: ctx.a.token, body: { status: 'INVESTIGATING' } })).status, 400);
  const detail = await call('GET', `/incidents/${ctx.incidentId}`, { token: ctx.a.token });
  assert.equal(detail.body.status, 'CLOSED');
  assert.equal(detail.body.service.name, 'Checkout API');
  assert.ok(detail.body.acknowledgedAt && detail.body.resolvedAt && detail.body.closedAt);
  const activity = await call('GET', `/incidents/${ctx.incidentId}/activity`, { token: ctx.a.token });
  assert.equal(activity.body.length, 7); // created + 5 transitions + comment
});

await step('events flow through the outbox to analytics and audit projections (tenant-scoped)', async () => {
  await eventually(async () => {
    const audit = await call('GET', '/audit', { token: ctx.a.token });
    const items = Array.isArray(audit.body) ? audit.body : audit.body.items;
    assert.ok(items.length >= 7, `audit entries: ${items.length}`);
    assert.ok(items.every((e) => e.organizationId === undefined || e.organizationId === ctx.a.user.organizationId));
  });
  await eventually(async () => {
    const overview = await call('GET', '/analytics/overview', { token: ctx.a.token });
    assert.equal(overview.status, 200);
    assert.match(JSON.stringify(overview.body), /[1-9]/);
  });
  const auditB = await call('GET', '/audit', { token: ctx.b.token });
  const itemsB = Array.isArray(auditB.body) ? auditB.body : auditB.body.items;
  assert.ok(!JSON.stringify(itemsB).includes(ctx.incidentId), 'tenant B audit must not contain tenant A incident');
});

await step('files: validated upload, authenticated download round-trip, spoofed type rejected', async () => {
  const runbook = '# Checkout runbook\n\nIf checkout returns 5xx after a deploy, roll back the release.\n\nCheck the database connection pool saturation.';
  const form = new FormData();
  form.append('file', new Blob([runbook], { type: 'text/markdown' }), 'checkout-runbook.md');
  form.append('incidentId', ctx.incidentId);
  const up = await call('POST', '/files/upload', { token: ctx.a.token, body: form });
  assert.equal(up.status, 201, JSON.stringify(up.body));
  ctx.fileId = up.body.id;
  const dl = await call('GET', `/files/${ctx.fileId}/content`, { token: ctx.a.token, raw: true });
  assert.equal(dl.status, 200);
  assert.equal(await dl.text(), runbook);
  assert.match(dl.headers.get('content-disposition') ?? '', /attachment/);
  const spoof = new FormData();
  spoof.append('file', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'x.png');
  assert.equal((await call('POST', '/files/upload', { token: ctx.a.token, body: spoof })).status, 400);
  assert.equal((await call('GET', `/files/${ctx.fileId}/content`, { token: ctx.b.token })).status, 404, 'cross-tenant download');
});

await step('knowledge: index runbook and retrieve it via keyword search path (no embedding provider configured)', async () => {
  const r = await call('POST', `/ai/knowledge/files/${ctx.fileId}/index`, { token: ctx.a.token, body: { documentType: 'RUNBOOK', service: 'checkout-api' } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(r.body.status, 'SUCCESS', JSON.stringify(r.body));
  assert.equal(r.body.retrieval, 'lexical');
  assert.ok(r.body.chunks >= 1);
});

await step('AI investigation endpoint responds truthfully with AI disabled (no fabricated analysis)', async () => {
  const started = await call('POST', `/ai/investigations/incidents/${ctx.incidentId}/investigate`, { token: ctx.a.token });
  assert.equal(started.status, 202, JSON.stringify(started.body));
  const inv = await eventually(async () => {
    const r = await call('GET', `/ai/investigations/incidents/${ctx.incidentId}`, { token: ctx.a.token });
    assert.ok(r.body && r.body.status !== 'RUNNING', `status ${r.body?.status}`);
    return r.body;
  }, 30000);
  ctx.aiStatus = inv.status;
  assert.ok(['INSUFFICIENT_EVIDENCE', 'COMPLETED', 'FAILED'].includes(inv.status));
  assert.ok(!/root cause is/i.test(inv.rootCause ?? ''), 'disabled provider must not invent a root cause');
  const other = await call('GET', `/ai/investigations/incidents/${ctx.incidentId}`, { token: ctx.b.token });
  assert.ok(other.body === undefined || other.body === null || other.body === '', 'tenant B sees no investigation');
});

await step('owner adds a responder; responder is restricted by role', async () => {
  const created = await call('POST', '/auth/users', { token: ctx.a.token, body: { email: `responder-${run}@example.test`, fullName: 'Responder', role: 'RESPONDER', initialPassword: pw } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const login = await call('POST', '/auth/login', { body: { email: `responder-${run}@example.test`, password: pw } });
  assert.equal(login.body.user.organizationId, ctx.a.user.organizationId);
  ctx.responder = login.body.tokens.accessToken;
  assert.equal((await call('GET', '/auth/users', { token: ctx.responder })).status, 403);
  assert.equal((await call('POST', '/services', { token: ctx.responder, body: { name: 'x', slug: 'x-svc' } })).status, 403);
  assert.equal((await call('GET', `/incidents/${ctx.incidentId}`, { token: ctx.responder })).status, 200);
});

await step('logout revokes refresh tokens', async () => {
  const fresh = await call('POST', '/auth/login', { body: { email: `owner-b-${run}@example.test`, password: pw } });
  assert.equal((await call('POST', '/auth/logout', { token: fresh.body.tokens.accessToken })).status, 200);
  assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: fresh.body.tokens.refreshToken } })).status, 401);
});

await step('SECURITY: internal service routes and /metrics are not reachable through the edge', async () => {
  for (const p of ['/incidents/internal/worker/active', '/notifications/internal/worker/retryable', `/files/internal/ai/${ctx.fileId}/content`, '/ai/knowledge/internal/files/x/deleted', '/metrics']) {
    const r = await call('GET', p, { raw: true });
    assert.equal(r.status, 404, p);
  }
});

await step('SECURITY: edge rate-limits credential stuffing on /auth/login', async () => {
  const statuses = [];
  for (let i = 0; i < 30; i++) statuses.push((await call('POST', '/auth/login', { body: { email: `nobody-${run}@example.test`, password: 'Wrongpassw0rd' } })).status);
  assert.ok(statuses.includes(429), `statuses: ${[...new Set(statuses)]}`);
});

socketA?.disconnect();
socketB?.disconnect();
const failed = results.filter(([s]) => s === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} journey steps passed (AI investigation final status: ${ctx.aiStatus ?? 'n/a'})`);
process.exit(failed ? 1 : 0);
