const assert = require('node:assert/strict');
const test = require('node:test');
const { AnalyticsService } = require('../dist/analytics/analytics.service.js');

test('incident-created projection persists tenant and severity metrics atomically', async () => {
  const writes = { projection: [], metric: [], daily: [], checkpoints: [] };
  const tx = {
    incidentProjection: { upsert: async (args) => writes.projection.push(args) },
    incidentMetric: { upsert: async (args) => writes.metric.push(args) },
    dailyAggregate: {
      findUnique: async () => null,
      create: async (args) => writes.daily.push(args),
    },
    eventCheckpoint: { create: async (args) => writes.checkpoints.push(args) },
  };
  const prisma = {
    eventCheckpoint: { findUnique: async () => null },
    $transaction: async (operation) => operation(tx),
  };
  const service = new AnalyticsService(prisma);

  await service.processIncidentCreated('event-1', {
    incidentId: 'incident-1',
    organizationId: 'org-a',
    title: 'Latency',
    severity: 'SEV2',
    status: 'OPEN',
    createdByUserId: 'user-a',
  }, '2026-10-01T12:00:00.000Z');

  assert.equal(writes.projection[0].create.organizationId, 'org-a');
  assert.equal(writes.metric[0].create.slaTargetMin, 120);
  assert.equal(writes.daily[0].data.sev2Count, 1);
  assert.equal(writes.checkpoints[0].data.eventId, 'event-1');
});

test('processed analytics events are ignored idempotently', async () => {
  let transactions = 0;
  const service = new AnalyticsService({
    eventCheckpoint: { findUnique: async () => ({ eventId: 'event-1' }) },
    $transaction: async () => { transactions += 1; },
  });

  await service.processIncidentCreated('event-1', {}, '2026-10-01T12:00:00.000Z');
  assert.equal(transactions, 0);
});