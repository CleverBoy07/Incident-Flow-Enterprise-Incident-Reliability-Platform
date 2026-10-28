const assert = require('node:assert/strict');
const test = require('node:test');
const { NotificationsService } = require('../dist/notifications/notifications.service.js');
const { NotificationsController } = require('../dist/notifications/notifications.controller.js');

test('notification queue uses authenticated organization scope', async () => {
  let created;
  const outbox = [];
  const prisma = {
    notification: {
      create: async ({ data }) => {
        created = data;
        return { id: 'notification-1', ...data };
      },
    },
    outboxEvent: { create: async ({ data }) => { outbox.push(data); return data; } },
    $transaction: async (fn) => fn(prisma),
  };
  const service = new NotificationsService(prisma, null, null, null);
  service.relay = { kick() {}, start() {}, stop: async () => {} };

  await service.queue({
    organizationId: 'attacker-org',
    recipientUserId: 'recipient-1',
    channel: 'IN_APP',
    subject: 'subject',
    message: 'message',
  }, 'authenticated-org');

  assert.equal(created.organizationId, 'authenticated-org');
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].type, 'notification.queued');
  assert.equal(outbox[0].payload.organizationId, 'authenticated-org');
});

function deliveryFixture(initial) {
  const row = { id: 'n-1', organizationId: 'org-a', recipientUserId: 'u', channel: 'IN_APP', subject: 's', message: 'm', metadata: {}, deletedAt: null, deliveryLockedUntil: null, retryCount: 0, ...initial };
  const outbox = [];
  const sends = [];
  const prisma = {
    notification: {
      updateMany: async ({ where }) => {
        const leaseFree = !row.deliveryLockedUntil || row.deliveryLockedUntil < new Date();
        if (row.deletedAt || !where.status.in.includes(row.status) || !leaseFree) return { count: 0 };
        row.deliveryLockedUntil = new Date(Date.now() + 60_000);
        return { count: 1 };
      },
      findUnique: async () => row,
      update: async ({ data }) => Object.assign(row, data, data.retryCount ? { retryCount: row.retryCount + 1 } : {}),
    },
    outboxEvent: { create: async ({ data }) => { outbox.push(data); return data; } },
    $transaction: async (fn) => fn(prisma),
  };
  const inapp = { send: async (n) => { sends.push(n.id); return { status: 'SUCCESS', provider: 'in-app', providerMessageId: 'pm-1' }; } };
  const service = new NotificationsService(prisma, null, null, inapp);
  service.relay = { kick() {}, start() {}, stop: async () => {} };
  return { service, row, outbox, sends, inapp };
}

test('delivery marks SENT and emits notification.sent through the outbox', async () => {
  const { service, row, outbox, sends } = deliveryFixture({ status: 'QUEUED' });
  await service.processQueued('n-1', 'evt-1');
  assert.equal(row.status, 'SENT');
  assert.equal(row.deliveryLockedUntil, null);
  assert.deepEqual(sends, ['n-1']);
  assert.equal(outbox[0].type, 'notification.sent');
});

test('redelivery of an already SENT notification does not send it again', async () => {
  const { service, sends } = deliveryFixture({ status: 'SENT' });
  await service.processQueued('n-1', 'evt-dup');
  assert.deepEqual(sends, []);
});

test('a notification leased by another consumer is not sent concurrently', async () => {
  const { service, sends } = deliveryFixture({ status: 'QUEUED', deliveryLockedUntil: new Date(Date.now() + 30_000) });
  await service.processQueued('n-1', 'evt-2');
  assert.deepEqual(sends, []);
});

test('provider failure records FAILED, releases the lease, and rethrows for bounded bus retry', async () => {
  const { service, row, inapp } = deliveryFixture({ status: 'QUEUED' });
  inapp.send = async () => ({ status: 'FAILED', provider: 'in-app', errorCategory: 'PROVIDER_ERROR', errorMessage: 'boom' });
  await assert.rejects(service.processQueued('n-1', 'evt-3'), /boom/);
  assert.equal(row.status, 'FAILED');
  assert.equal(row.deliveryLockedUntil, null);
});

test('list limit is clamped to protect the database', async () => {
  let take;
  const service = new NotificationsService({ notification: { findMany: async (args) => { take = args.take; return []; } } }, null, null, null);
  await service.list('org-a', 1e9);
  assert.equal(take, 200);
});

test('viewers cannot send notifications to external channels', async () => {
  let queued = 0;
  const controller = new NotificationsController({ queue: async () => { queued++; return { id: 'n', status: 'QUEUED' }; } });
  await assert.rejects(controller.send({ orgId: 'org', role: 'VIEWER', sub: 'u' }, { recipientUserId: 'u', channel: 'EMAIL', subject: 's', message: 'm' }), /cannot send/);
  assert.equal(queued, 0);
  await controller.send({ orgId: 'org', role: 'RESPONDER', sub: 'u' }, { recipientUserId: 'u', channel: 'EMAIL', subject: 's', message: 'm' });
  assert.equal(queued, 1);
});
