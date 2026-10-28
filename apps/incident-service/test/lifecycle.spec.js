const assert = require('node:assert/strict');
const test = require('node:test');
const { IncidentsService } = require('../dist/incidents/incidents.service.js');

const user = { sub: 'user-a', email: 'a@example.test', orgId: 'org-a', role: 'RESPONDER' };

function serviceFixture() {
  const realtimeEvents = [];
  const activities = [];
  const queries = [];
  const creates = [];
  const invalidations = [];
  const incident = {
    id: 'incident-1',
    organizationId: 'org-a',
    serviceId: 'service-1',
    title: 'Database latency',
    description: 'Latency is above the alert threshold.',
    severity: 'SEV2',
    status: 'OPEN',
    responders: [],
  };
  const outbox = [];
  const prisma = {
    service: { findFirst: async (args) => { queries.push(args.where); return { id: 'service-1', organizationId: 'org-a' }; } },
    incident: {
      create: async ({ data }) => { creates.push(data); return incident; },
      findFirst: async () => incident,
      findFirstOrThrow: async () => incident,
      updateMany: async ({ where, data }) => {
        if (where.status !== incident.status) return { count: 0 };
        Object.assign(incident, data);
        return { count: 1 };
      },
    },
    incidentActivity: { create: async ({ data }) => { activities.push(data); return data; } },
    incidentComment: { create: async ({ data }) => ({ id: 'comment-1', ...data }) },
    outboxEvent: { create: async ({ data }) => { outbox.push(data); return data; } },
    $transaction: async (operation) => Array.isArray(operation) ? operation : operation(prisma),
  };
  const service = new IncidentsService(prisma, {
    emitIncidentCreated: (incident) => realtimeEvents.push({ event: 'created', incident }),
    emitIncidentUpdated: (incident) => realtimeEvents.push({ event: 'updated', incident }),
    emitIncidentCommentAdded: (comment) => realtimeEvents.push({ event: 'comment', comment }),
  });
  service.cache = { del: async () => {}, delByPrefix: async (prefix) => invalidations.push(prefix), get: async () => null, set: async () => {} };
  service.idempotency = {
    getResult: async () => null,
    acquireKey: async () => true,
    storeResult: async () => {},
    releaseKey: async () => {},
  };
  const kicks = [];
  service.relay = { kick: () => kicks.push(1), start() {}, stop: async () => {} };
  // Events are now written to the outbox inside the transaction; expose them
  // under the old name so assertions read naturally.
  const published = outbox;
  return { service, prisma, incident, activities, published, outbox, kicks, realtimeEvents, queries, creates, invalidations };
}

test('incident creation requires an idempotency key', async () => {
  const { service } = serviceFixture();
  await assert.rejects(
    () => service.createIncident(user, { serviceId: 'service-1', title: 'title', description: 'long enough description', severity: 'SEV2' }),
    /idempotency-key header is required/,
  );
});

test('incident creation uses authenticated tenant scope and publishes its event', async () => {
  const { service, published, realtimeEvents, queries, creates, invalidations } = serviceFixture();
  const created = await service.createIncident(user, {
    serviceId: 'service-1',
    title: 'Database latency',
    description: 'Latency is above the alert threshold.',
    severity: 'SEV2',
  }, 'idem-key-1');

  assert.equal(created.organizationId, 'org-a');
  assert.deepEqual(queries[0], { id: 'service-1', organizationId: 'org-a', deletedAt: null });
  assert.equal(creates[0].organizationId, 'org-a');
  assert.equal(creates[0].createdByUserId, 'user-a');
  assert.deepEqual(invalidations, ['incidents:list:org-a']);
  assert.equal(published.length, 1);
  assert.equal(published[0].payload.organizationId, 'org-a');
  assert.equal(published[0].payload.createdByUserId, 'user-a');
  assert.deepEqual(realtimeEvents, [{ event: 'created', incident: created }]);
});

test('failed incident creation does not emit a realtime success event', async () => {
  const { service, prisma, realtimeEvents } = serviceFixture();
  prisma.service.findFirst = async () => null;

  await assert.rejects(
    () => service.createIncident(user, { serviceId: 'service-from-other-org', title: 'Database latency', description: 'Latency is above the alert threshold.', severity: 'SEV2' }, 'idem-failed-1'),
    /service not found/,
  );
  assert.deepEqual(realtimeEvents, []);
});

test('incident reads remain tenant-scoped', async () => {
  let where;
  const prisma = { incident: { findFirst: async (args) => { where = args.where; return null; } } };
  const service = new IncidentsService(prisma, {});

  await assert.rejects(() => service.getIncidentById(user, 'incident-from-other-org'), /incident not found/);
  assert.deepEqual(where, { id: 'incident-from-other-org', organizationId: 'org-a', deletedAt: null });
});

test('service listing remains tenant-scoped', async () => {
  let args;
  const prisma = { service: { findMany: async (input) => { args = input; return []; } } };
  const service = new IncidentsService(prisma, {});

  await service.listServices(user);
  assert.deepEqual(args.where, { organizationId: 'org-a', deletedAt: null, isActive: true });
});

test('service creation derives its organization from the authenticated user', async () => {
  let args;
  const prisma = { service: { create: async (input) => { args = input; return input.data; } } };
  const service = new IncidentsService(prisma, {});

  const created = await service.createService(user, {
    name: 'Checkout API', slug: 'checkout-api', description: 'Processes checkout requests',
  });

  assert.equal(created.organizationId, 'org-a');
  assert.equal(args.data.organizationId, 'org-a');
  assert.deepEqual(args.select, { id: true, name: true, slug: true, description: true });
});

test('status updates persist activity and publish the previous status', async () => {
  const { service, activities, published } = serviceFixture();
  const updated = await service.updateIncidentStatus(user, 'incident-1', { status: 'ACKNOWLEDGED', note: 'Responder engaged' });

  assert.equal(updated.status, 'ACKNOWLEDGED');
  assert.equal(activities[0].action, 'INCIDENT_STATUS_CHANGED');
  assert.deepEqual(activities[0].metadata, { from: 'OPEN', to: 'ACKNOWLEDGED', note: 'Responder engaged' });
  assert.equal(published.at(-1).payload.previousStatus, 'OPEN');
  assert.equal(published.at(-1).payload.newStatus, 'ACKNOWLEDGED');
});

test('incident events are written to the outbox in the same transaction and the relay is kicked', async () => {
  const { service, outbox, kicks } = serviceFixture();
  await service.createIncident(user, {
    serviceId: 'service-1', title: 'Database latency', description: 'Latency is above the alert threshold.', severity: 'SEV2',
  }, 'idem-outbox-1');
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].type, 'incident.created');
  assert.match(outbox[0].id, /^[0-9a-f-]{36}$/);
  assert.equal(outbox[0].organizationId, 'org-a');
  assert.equal(kicks.length, 1);
});

test('a failed transaction leaves no outbox row and does not kick the relay', async () => {
  const { service, prisma, outbox, kicks } = serviceFixture();
  prisma.incidentActivity.create = async () => { throw new Error('db down'); };
  await assert.rejects(() => service.createIncident(user, {
    serviceId: 'service-1', title: 'Database latency', description: 'Latency is above the alert threshold.', severity: 'SEV2',
  }, 'idem-outbox-2'), /db down/);
  // The fake has no rollback, so the assertion is that we never reach kick.
  assert.equal(kicks.length, 0);
  assert.equal(outbox.length, 0);
});

test('idempotency keys are scoped to tenant and user so cached responses never cross tenants', async () => {
  const { service } = serviceFixture();
  const seen = [];
  service.idempotency = {
    getResult: async (key) => { seen.push(key); return null; },
    acquireKey: async () => true,
    storeResult: async () => {},
    releaseKey: async () => {},
  };
  const dto = { serviceId: 'service-1', title: 'Database latency', description: 'Latency is above the alert threshold.', severity: 'SEV2' };
  await service.createIncident(user, dto, 'shared-key-1');
  await service.createIncident({ ...user, sub: 'user-b', orgId: 'org-b' }, dto, 'shared-key-1').catch(() => undefined);
  assert.equal(seen.length, 2);
  assert.notEqual(seen[0], seen[1]);
  assert.match(seen[0], /org-a:user-a:shared-key-1$/);
  assert.match(seen[1], /org-b:user-b:shared-key-1$/);
});

test('malformed idempotency keys are rejected', async () => {
  const { service } = serviceFixture();
  await assert.rejects(() => service.createIncident(user, {}, 'bad key with spaces'), /idempotency-key must be/);
});

test('invalid status transitions are rejected (CLOSED is terminal, OPEN cannot be re-opened to OPEN)', async () => {
  const { service, incident, outbox } = serviceFixture();
  await assert.rejects(() => service.updateIncidentStatus(user, 'incident-1', { status: 'OPEN' }), /cannot transition incident from OPEN to OPEN/);
  incident.status = 'CLOSED';
  await assert.rejects(() => service.updateIncidentStatus(user, 'incident-1', { status: 'INVESTIGATING' }), /from CLOSED/);
  assert.equal(outbox.length, 0);
});

test('a concurrent status change is detected by compare-and-set and nothing is written', async () => {
  const { service, prisma, outbox, activities } = serviceFixture();
  prisma.incident.updateMany = async () => ({ count: 0 });
  await assert.rejects(() => service.updateIncidentStatus(user, 'incident-1', { status: 'ACKNOWLEDGED' }), /changed concurrently/);
  assert.equal(outbox.length, 0);
  assert.equal(activities.length, 0);
});

test('first transition out of OPEN records acknowledgement; resolving records resolver', async () => {
  const { service, incident } = serviceFixture();
  await service.updateIncidentStatus(user, 'incident-1', { status: 'RESOLVED' });
  assert.ok(incident.acknowledgedAt instanceof Date);
  assert.equal(incident.acknowledgedById, 'user-a');
  assert.equal(incident.resolvedById, 'user-a');
});

test('comments write activity and an outbox event atomically', async () => {
  const { service, outbox, activities } = serviceFixture();
  const comment = await service.addComment(user, 'incident-1', { message: 'Rolled back deploy' });
  assert.equal(comment.authorUserId, 'user-a');
  assert.equal(activities.at(-1).action, 'INCIDENT_COMMENT_ADDED');
  assert.equal(outbox.at(-1).type, 'incident.comment_added');
  assert.equal(outbox.at(-1).payload.commentId, 'comment-1');
});

test('an organization whose trial ended cannot declare incidents (402) but nothing is written', async () => {
  const { service, outbox, creates } = serviceFixture();
  service.entitlements = { check: async () => ({ active: false, checked: true, reason: 'trial_ended' }) };
  await assert.rejects(
    () => service.createIncident(user, { serviceId: 'service-1', title: 'Database latency', description: 'Latency is above the alert threshold.', severity: 'SEV2' }, 'idem-billing-1'),
    (error) => error.getStatus() === 402 && /free trial has ended/.test(error.message),
  );
  assert.equal(creates.length, 0);
  assert.equal(outbox.length, 0);
});

test('reads remain available to an organization without an active subscription', async () => {
  const { service } = serviceFixture();
  service.entitlements = { check: async () => ({ active: false, checked: true, reason: 'trial_ended' }) };
  const incident = await service.getIncidentById(user, 'incident-1').catch((e) => e);
  assert.ok(!(incident instanceof Error) || incident.getStatus?.() !== 402);
});
