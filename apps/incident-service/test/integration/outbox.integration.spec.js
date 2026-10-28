/**
 * Real-infrastructure reliability tests for the transactional outbox and the
 * event bus. Requires a DISPOSABLE PostgreSQL database with the incident
 * migrations applied and a disposable RabbitMQ:
 *
 *   INTEGRATION_INCIDENT_DATABASE_URL=postgresql://...?schema=incident
 *   INTEGRATION_RABBITMQ=host:port:user:pass
 *
 * Skipped when unset. Never point these at shared or persistent environments:
 * the tests truncate the OutboxEvent table and create/delete queues.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('../../generated/prisma');
const { OutboxRelay, outboxRecord, EventBus, RabbitMqClient } = require('@incident/shared');

const dbUrl = process.env.INTEGRATION_INCIDENT_DATABASE_URL;
const rmq = process.env.INTEGRATION_RABBITMQ;
const skip = !dbUrl || !rmq ? 'set INTEGRATION_INCIDENT_DATABASE_URL and INTEGRATION_RABBITMQ' : false;
const [host, port, user, pass] = (rmq ?? '').split(':');
const rabbitOpts = () => ({ host, port: Number(port), user, pass, maxReconnectDelayMs: 1000 });
const exchange = `itest.${randomUUID().slice(0, 8)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 15_000) {
  const start = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await sleep(100);
  }
}

test.describe('outbox + RabbitMQ (real infrastructure)', { skip }, () => {
  let prisma;
  const clients = [];
  const newBus = async () => {
    const client = new RabbitMqClient(rabbitOpts());
    clients.push(client);
    const bus = new EventBus(client, exchange);
    await bus.init();
    return { client, bus };
  };

  test.before(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
    await prisma.$executeRawUnsafe('TRUNCATE "OutboxEvent"');
  });
  test.after(async () => {
    for (const c of clients) await c.close().catch(() => {});
    await prisma.$disconnect();
  });

  test('business row and outbox row commit or roll back together', async () => {
    const aggregateId = `inc-${randomUUID()}`;
    await assert.rejects(prisma.$transaction(async (tx) => {
      await tx.outboxEvent.create({ data: outboxRecord({ type: 'incident.created', aggregateType: 'incident', aggregateId, organizationId: 'org-a', payload: { incidentId: aggregateId } }) });
      throw new Error('business write failed after outbox insert');
    }), /business write failed/);
    assert.equal(await prisma.outboxEvent.count({ where: { aggregateId } }), 0);
  });

  test('two concurrent relays publish every event exactly once per claim (SKIP LOCKED)', async () => {
    await prisma.$executeRawUnsafe('TRUNCATE "OutboxEvent"');
    const rows = Array.from({ length: 60 }, (_, i) => outboxRecord({ type: 'incident.created', aggregateType: 'incident', aggregateId: `a-${i}`, organizationId: 'org-a', payload: { i } }));
    await prisma.outboxEvent.createMany({ data: rows });
    const seen = [];
    const publisher = { publishEvent: async (e) => { await sleep(2); seen.push(e.eventId); } };
    const a = new OutboxRelay(prisma, publisher, { service: 'itest', batchSize: 7 });
    const b = new OutboxRelay(prisma, publisher, { service: 'itest', batchSize: 7 });
    for (let i = 0; i < 20; i++) await Promise.all([a.runOnce(), b.runOnce()]);
    assert.equal(seen.length, 60);
    assert.equal(new Set(seen).size, 60);
    assert.equal(await prisma.outboxEvent.count({ where: { publishedAt: null } }), 0);
  });

  test('crash after broker confirm but before marking published: event is republished with the SAME id after lease expiry', async () => {
    await prisma.$executeRawUnsafe('TRUNCATE "OutboxEvent"');
    const row = outboxRecord({ type: 'incident.created', aggregateType: 'incident', aggregateId: 'crash', organizationId: 'org-a', payload: {} });
    await prisma.outboxEvent.create({ data: row });
    const published = [];
    const publisher = { publishEvent: async (e) => published.push(e.eventId) };
    // Simulate the process dying right after the confirm: the "mark
    // published" UPDATE never reaches the database.
    const crashingDb = {
      $queryRawUnsafe: (...args) => prisma.$queryRawUnsafe(...args),
      $executeRawUnsafe: (sql, ...v) => (/"publishedAt" = now\(\)/.test(sql) ? Promise.reject(new Error('process crashed')) : prisma.$executeRawUnsafe(sql, ...v)),
    };
    await new OutboxRelay(crashingDb, publisher, { service: 'itest', leaseMs: 300 }).runOnce().catch(() => {});
    assert.deepEqual(published, [row.id]);
    // While the lease is held nobody else may claim it.
    const survivor = new OutboxRelay(prisma, publisher, { service: 'itest', leaseMs: 300 });
    // The failed mark is recorded as a publish failure with backoff; make it due now.
    await prisma.$executeRawUnsafe(`UPDATE "OutboxEvent" SET "availableAt" = now(), "lockedUntil" = now() + interval '300 milliseconds' WHERE id = $1`, row.id);
    assert.equal(await survivor.runOnce(), 0);
    await sleep(400);
    assert.equal(await survivor.runOnce(), 1);
    assert.deepEqual(published, [row.id, row.id]); // at-least-once, same eventId => consumers dedupe
    const stored = await prisma.outboxEvent.findUnique({ where: { id: row.id } });
    assert.ok(stored.publishedAt);
  });

  test('broker unavailable: rows stay pending with backoff, then publish once the broker is reachable', async () => {
    await prisma.$executeRawUnsafe('TRUNCATE "OutboxEvent"');
    const row = outboxRecord({ type: 'incident.created', aggregateType: 'incident', aggregateId: 'down', organizationId: 'org-a', payload: {} });
    await prisma.outboxEvent.create({ data: row });
    const deadBroker = new EventBus(new RabbitMqClient({ host: '127.0.0.1', port: 1, user: 'x', pass: 'x' }), exchange);
    assert.equal(await new OutboxRelay(prisma, deadBroker, { service: 'itest' }).runOnce(), 0);
    const pending = await prisma.outboxEvent.findUnique({ where: { id: row.id } });
    assert.equal(pending.publishedAt, null);
    assert.equal(pending.attempts, 1);
    assert.ok(pending.availableAt > new Date());
    assert.ok(pending.lastError);

    await prisma.outboxEvent.update({ where: { id: row.id }, data: { availableAt: new Date() } });
    const { bus } = await newBus();
    assert.equal(await new OutboxRelay(prisma, bus, { service: 'itest' }).runOnce(), 1);
  });

  test('end to end over a real broker: outbox -> RabbitMQ -> consumer, with retry via TTL queue and DLQ for poison', async () => {
    await prisma.$executeRawUnsafe('TRUNCATE "OutboxEvent"');
    const queue = `itest.consumer.${randomUUID().slice(0, 6)}`;
    const { bus: consumerBus, client: consumerClient } = await newBus();
    const handled = new Map();
    let failuresLeft = 2;
    await consumerBus.subscribe(queue, ['incident.#'], async (event) => {
      if (event.payload.failTwice && failuresLeft-- > 0) throw new Error('transient');
      handled.set(event.eventId, (handled.get(event.eventId) ?? 0) + 1);
    }, { retryDelaysMs: [200, 400], maxAttempts: 4 });

    const ok = outboxRecord({ type: 'incident.created', aggregateType: 'incident', aggregateId: 'e2e-1', organizationId: 'org-a', payload: { n: 1 } });
    const flaky = outboxRecord({ type: 'incident.created', aggregateType: 'incident', aggregateId: 'e2e-2', organizationId: 'org-a', payload: { failTwice: true } });
    await prisma.outboxEvent.createMany({ data: [ok, flaky] });
    const { bus: producerBus } = await newBus();
    await new OutboxRelay(prisma, producerBus, { service: 'itest' }).runOnce();

    await waitFor(() => handled.has(ok.id) && handled.has(flaky.id));
    assert.equal(handled.get(flaky.id), 1);

    // Poison message published straight to the exchange lands in the DLQ.
    await consumerClient.publish(exchange, 'incident.created', { not: 'an event' });
    await waitFor(async () => (await consumerClient.queueDepth(`${queue}.dlq`)) === 1);
  });

  test('consumer recovers after the broker force-closes its connection', { skip: !process.env.INTEGRATION_RABBITMQ_CONTAINER && 'set INTEGRATION_RABBITMQ_CONTAINER to run' }, async () => {
    const { execFileSync } = require('node:child_process');
    const queue = `itest.reconnect.${randomUUID().slice(0, 6)}`;
    const { bus: consumerBus } = await newBus();
    const got = [];
    await consumerBus.subscribe(queue, ['incident.#'], async (event) => { got.push(event.eventId); });
    execFileSync('docker', ['exec', process.env.INTEGRATION_RABBITMQ_CONTAINER, 'rabbitmqctl', 'close_all_connections', 'itest']);
    await sleep(500);
    const { bus: producer } = await newBus();
    const eventId = randomUUID();
    await waitFor(async () => {
      await producer.publishEvent({ eventId, type: 'incident.created', occurredAt: new Date().toISOString(), payload: {} }).catch(() => {});
      return got.includes(eventId);
    }, 20_000);
  });
});

test.describe('outbox clock skew (real PostgreSQL)', { skip: !process.env.INTEGRATION_INCIDENT_DATABASE_URL && 'set INTEGRATION_INCIDENT_DATABASE_URL' }, () => {
  test('a new row stamped by an app clock that runs ahead of the database is still published immediately', async () => {
    const prisma = new PrismaClient({ datasources: { db: { url: process.env.INTEGRATION_INCIDENT_DATABASE_URL } } });
    try {
      await prisma.$executeRawUnsafe('TRUNCATE "OutboxEvent"');
      const row = outboxRecord({ type: 'incident.created', aggregateType: 'incident', aggregateId: 'skew', organizationId: 'org-a', payload: {} });
      await prisma.outboxEvent.create({ data: { ...row, availableAt: new Date(Date.now() + 10 * 60_000), createdAt: new Date(Date.now() + 10 * 60_000) } });
      const published = [];
      assert.equal(await new OutboxRelay(prisma, { publishEvent: async (e) => published.push(e.eventId) }, { service: 'itest' }).runOnce(), 1);
      assert.deepEqual(published, [row.id]);
    } finally {
      await prisma.$disconnect();
    }
  });
});
