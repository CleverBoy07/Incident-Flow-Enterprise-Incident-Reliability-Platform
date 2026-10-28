const assert = require('node:assert/strict');
const test = require('node:test');
const { AuditService } = require('../dist/audit/audit.service.js');

test('audit projection persists the event tenant and checkpoint together', async () => {
  const writes = { logs: [], checkpoints: [] };
  const tx = {
    auditLog: { create: async (args) => writes.logs.push(args) },
    eventCheckpoint: { create: async (args) => writes.checkpoints.push(args) },
  };
  const service = new AuditService({
    eventCheckpoint: { findUnique: async () => null },
    $transaction: async (operation) => operation(tx),
  });

  await service.processIncidentCreated('event-1', '2026-10-01T12:00:00.000Z', {
    incidentId: 'incident-1',
    organizationId: 'org-a',
    title: 'Latency',
    severity: 'SEV2',
    status: 'OPEN',
    createdByUserId: 'user-a',
  });

  assert.equal(writes.logs[0].data.organizationId, 'org-a');
  assert.equal(writes.logs[0].data.entityId, 'incident-1');
  assert.equal(writes.checkpoints[0].data.eventId, 'event-1');
});

test('duplicate audit events do not write a second record', async () => {
  let transactions = 0;
  const service = new AuditService({
    eventCheckpoint: { findUnique: async () => ({ eventId: 'event-1' }) },
    $transaction: async () => { transactions += 1; },
  });

  await service.processIncidentCreated('event-1', '2026-10-01T12:00:00.000Z', {});
  assert.equal(transactions, 0);
});