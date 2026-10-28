const assert = require('node:assert/strict');
const test = require('node:test');
const { OutboxRelay, outboxRecord } = require('../dist/messaging/outbox.js');

function fakeDb(rows) {
  const statements = [];
  return {
    statements,
    $queryRawUnsafe: async (sql) => {
      statements.push(sql);
      if (sql.trim().startsWith('UPDATE')) return rows.splice(0);
      return [{ pending: 0, oldest: null }];
    },
    $executeRawUnsafe: async (sql, ...values) => { statements.push({ sql, values }); return 1; },
  };
}

const row = (id, attempts = 1) => ({ id, type: 'incident.created', payload: { incidentId: 'i' }, occurredAt: new Date(), attempts });

test('outboxRecord produces a uuid event id and carries tenant + aggregate', () => {
  const rec = outboxRecord({ type: 't', aggregateType: 'incident', aggregateId: 'i-1', organizationId: 'org', payload: { a: 1 } });
  assert.match(rec.id, /^[0-9a-f-]{36}$/);
  assert.equal(rec.organizationId, 'org');
});

test('claim uses SKIP LOCKED with a lease, and rows are marked published only after a confirmed publish', async () => {
  const db = fakeDb([row('e-1'), row('e-2')]);
  const published = [];
  const relay = new OutboxRelay(db, { publishEvent: async (e) => published.push(e.eventId) }, { service: 'test' });
  assert.equal(await relay.runOnce(), 2);
  assert.match(db.statements[0], /FOR UPDATE SKIP LOCKED/);
  assert.match(db.statements[0], /"lockedUntil" < now\(\)/);
  // New rows must not depend on the app clock matching the DB clock.
  assert.match(db.statements[0], /attempts = 0 OR "availableAt" <= now\(\)/);
  assert.deepEqual(published, ['e-1', 'e-2']);
  const marks = db.statements.filter((s) => typeof s === 'object' && /"publishedAt" = now\(\)/.test(s.sql));
  assert.equal(marks.length, 2);
  // Only the lease owner may mark the row.
  assert.match(marks[0].sql, /"lockedBy" = \$2/);
});

test('publish failure schedules a backoff retry and never marks the row published', async () => {
  const db = fakeDb([row('e-1', 2)]);
  const relay = new OutboxRelay(db, { publishEvent: async () => { throw new Error('nack'); } }, { service: 'test' });
  assert.equal(await relay.runOnce(), 0);
  const updates = db.statements.filter((s) => typeof s === 'object');
  assert.ok(updates.every((u) => !/"publishedAt" = now\(\)/.test(u.sql)));
  assert.ok(updates.some((u) => /"availableAt" = now\(\)/.test(u.sql) && u.values[2] === 'nack'));
});

test('rows that exhaust maxAttempts are parked (deadAt) instead of retried forever', async () => {
  const db = fakeDb([row('e-1', 5)]);
  const relay = new OutboxRelay(db, { publishEvent: async () => { throw new Error('nack'); } }, { service: 'test', maxAttempts: 5 });
  await relay.runOnce();
  assert.ok(db.statements.some((s) => typeof s === 'object' && /"deadAt" = now\(\)/.test(s.sql)));
});

test('the published event keeps the outbox id as eventId (consumer dedupe key)', async () => {
  const db = fakeDb([row('stable-id')]);
  let seen;
  await new OutboxRelay(db, { publishEvent: async (e) => { seen = e; } }, { service: 'test' }).runOnce();
  assert.equal(seen.eventId, 'stable-id');
  assert.equal(seen.schemaVersion, 1);
});
