const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const { WorkerService } = require('../dist/worker/worker.service.js');
const { RabbitMqClient } = require('../../../packages/shared/dist/messaging/rabbitmq-client.js');
const { RedisCache } = require('../../../packages/shared/dist/cache/redis-cache.js');

function workerWithFakes() {
  const worker = new WorkerService();
  worker.initialized = true;
  return worker;
}

test('worker releases only its own Redis lock value', async () => {
  const worker = workerWithFakes();
  const releases = [];
  const setValues = [];
  worker.redis = {
    setNx: async (key, value) => {
      setValues.push({ key, value });
      return true;
    },
    releaseLock: async (...args) => releases.push(args),
  };
  worker.bus = { publish: async () => {} };
  worker.activeIncidents = async () => [];

  await worker.runEscalationScan();

  assert.equal(setValues[0].value, releases[0][1]);
  assert.notEqual(releases[0][1], '1');
  assert.deepEqual(releases[0][0], 'worker:lock:escalation');
});

test('DLQ forwarding failure requeues the original message', async () => {
  const worker = workerWithFakes();
  const nacks = [];
  let reads = 0;
  worker.rabbit = {
    getOne: async () => reads++ === 0
      ? { content: Buffer.from(JSON.stringify({ eventId: 'event-1' })) }
      : false,
    sendToQueue: async () => { throw new Error('broker unavailable'); },
    nack: (message, requeue) => nacks.push({ message, requeue }),
  };
  worker.bus = { publish: async () => {} };

  const result = await worker.reprocessDlqBatch(1);

  assert.equal(result.processedCount, 0);
  assert.equal(nacks.length, 1);
  assert.equal(nacks[0].requeue, true);
});

test('malformed DLQ messages are quarantined instead of retried forever', async () => {
  const worker = workerWithFakes();
  const sent = [];
  const acks = [];
  let reads = 0;
  worker.rabbit = {
    getOne: async () => reads++ === 0 ? { content: Buffer.from('{not-json') } : false,
    sendToQueue: async (queue, payload) => sent.push({ queue, payload }),
    ack: (message) => acks.push(message),
    nack: () => assert.fail('poison message must not be requeued after quarantine'),
  };
  worker.bus = { publish: async () => {} };

  const result = await worker.reprocessDlqBatch(1);

  assert.equal(result.quarantinedCount, 1);
  assert.equal(sent[0].queue, 'notification.poison');
  assert.equal(sent[0].payload.reason, 'invalid-json');
  assert.equal(acks.length, 1);
});

test('RabbitMQ waits for drain when a persistent write fills the channel buffer', async () => {
  const client = new RabbitMqClient();
  const channel = new EventEmitter();
  let writes = 0;
  channel.publish = (_exchange, _routingKey, _content, _options, confirmed) => {
    writes += 1;
    confirmed(null);
    return false;
  };
  client.channel = channel;

  let completed = false;
  const publish = client.publish('incident.events', 'incident.created', { id: 'event-1' })
    .then(() => { completed = true; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(completed, false);
  channel.emit('drain');
  await publish;
  assert.equal(writes, 1);
});

test('RabbitMQ publish rejects when the broker negatively confirms a persistent write', async () => {
  const client = new RabbitMqClient();
  const channel = new EventEmitter();
  channel.publish = (_exchange, _routingKey, _content, _options, confirmed) => {
      confirmed(new Error('broker nacked publish'));
      return true;
    };
  client.channel = channel;

  await assert.rejects(
    () => client.publish('incident.events', 'incident.created', { id: 'event-1' }),
    /broker nacked publish/,
  );
});

test('RabbitMQ publish rejects when its confirm channel closes before confirmation', async () => {
  const client = new RabbitMqClient({ confirmTimeoutMs: 1_000 });
  const channel = new EventEmitter();
  channel.publish = () => true;
  client.channel = channel;

  const publish = client.publish('incident.events', 'incident.created', { id: 'event-1' });
  channel.emit('close');

  await assert.rejects(publish, /channel closed before publisher confirmation/);
});

test('RabbitMQ publish times out when the broker never confirms a write', async () => {
  const client = new RabbitMqClient({ confirmTimeoutMs: 10 });
  const channel = new EventEmitter();
  channel.publish = () => true;
  client.channel = channel;

  await assert.rejects(
    () => client.publish('incident.events', 'incident.created', { id: 'event-1' }),
    /publisher confirmation timed out after 10ms/,
  );
});

test('Redis lock release deletes only when the value matches', async () => {
  const cache = new RedisCache();
  const calls = [];
  cache.client = {
    eval: async (...args) => {
      calls.push(args);
      return 1;
    },
  };

  assert.equal(await cache.releaseLock('worker:lock:test', 'owner-token'), true);
  assert.equal(calls[0][1], 1);
  assert.equal(calls[0][2], 'worker:lock:test');
  assert.equal(calls[0][3], 'owner-token');
});

test('worker shutdown closes Redis and RabbitMQ connections', async () => {
  const worker = workerWithFakes();
  const closed = [];
  worker.redis = { disconnect: async () => closed.push('redis') };
  worker.rabbit = { close: async () => closed.push('rabbit') };

  await worker.onApplicationShutdown();

  assert.deepEqual(closed.sort(), ['rabbit', 'redis']);
});
