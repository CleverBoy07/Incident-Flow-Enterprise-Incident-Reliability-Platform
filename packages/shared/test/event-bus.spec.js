const assert = require('node:assert/strict');
const test = require('node:test');
const { EventBus, NonRetryableError } = require('../dist/messaging/event-bus.js');

function harness(handler, options = {}) {
  const sent = [];
  let consumer;
  const rabbit = {
    hooks: [],
    onConnected: async (hook) => { rabbit.hooks.push(hook); await hook(); },
    connect: async () => {},
    assertExchange: async () => {},
    assertQueue: async () => {},
    bindQueue: async () => {},
    consume: async (_queue, fn) => { consumer = fn; },
    sendToQueue: async (queue, body, opts) => { if (rabbit.failSends) throw new Error('broker down'); sent.push({ queue, body, opts }); },
  };
  const bus = new EventBus(rabbit);
  const deliver = async (body, headers = {}) => {
    const outcome = [];
    const msg = { content: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)), properties: { headers, messageId: body.eventId } };
    await consumer(msg, () => outcome.push('ack'), (requeue) => outcome.push(requeue ? 'requeue' : 'drop'));
    return outcome;
  };
  return { bus, rabbit, sent, deliver, subscribe: () => bus.subscribe('q', ['x.#'], handler, options) };
}

const event = { eventId: 'e-1', type: 'x.y', occurredAt: new Date().toISOString(), payload: { a: 1 } };

test('successful handler acks', async () => {
  const h = harness(async () => {});
  await h.subscribe();
  assert.deepEqual(await h.deliver(event), ['ack']);
  assert.equal(h.sent.length, 0);
});

test('failing handler is scheduled on a delay queue with an incremented attempt, then acked', async () => {
  const h = harness(async () => { throw new Error('transient'); }, { retryDelaysMs: [100, 1000] });
  await h.subscribe();
  assert.deepEqual(await h.deliver(event), ['ack']);
  assert.equal(h.sent[0].queue, 'q.retry.100ms');
  assert.equal(h.sent[0].opts.headers['x-incidentflow-attempt'], 2);
  assert.equal(h.sent[0].opts.messageId, 'e-1');
  // second failure uses the next delay tier
  await h.deliver(event, { 'x-incidentflow-attempt': 2 });
  assert.equal(h.sent[1].queue, 'q.retry.1000ms');
});

test('exhausted attempts go to the DLQ with a reason instead of looping forever', async () => {
  const h = harness(async () => { throw new Error('permanent'); }, { maxAttempts: 3 });
  await h.subscribe();
  assert.deepEqual(await h.deliver(event, { 'x-incidentflow-attempt': 3 }), ['ack']);
  assert.equal(h.sent[0].queue, 'q.dlq');
  assert.match(h.sent[0].opts.headers['x-dead-letter-reason'], /permanent/);
});

test('NonRetryableError dead-letters immediately', async () => {
  const h = harness(async () => { throw new NonRetryableError('bad data'); });
  await h.subscribe();
  await h.deliver(event);
  assert.equal(h.sent[0].queue, 'q.dlq');
});

test('malformed JSON and contract violations are dead-lettered without calling the handler', async () => {
  let calls = 0;
  const h = harness(async () => { calls++; }, { validate: (e) => (e.payload.a === 1 ? 'a must not be 1' : null) });
  await h.subscribe();
  await h.deliver('{not json');
  await h.deliver(event);
  await h.deliver({ ...event, eventId: undefined });
  assert.equal(calls, 0);
  assert.deepEqual(h.sent.map((s) => s.queue), ['q.dlq', 'q.dlq', 'q.dlq']);
  assert.match(h.sent[1].opts.headers['x-dead-letter-reason'], /a must not be 1/);
});

test('if the retry/DLQ hand-off fails the original is requeued, never dropped', async () => {
  const h = harness(async () => { throw new Error('transient'); });
  await h.subscribe();
  h.rabbit.failSends = true;
  assert.deepEqual(await h.deliver(event), ['requeue']);
  assert.deepEqual(await h.deliver('{bad'), ['requeue']);
});

test('events from a newer schema version are rejected rather than misinterpreted', async () => {
  const h = harness(async () => {});
  await h.subscribe();
  await h.deliver({ ...event, schemaVersion: 99 });
  assert.equal(h.sent[0].queue, 'q.dlq');
});

test('topology is registered as a reconnect hook', async () => {
  const h = harness(async () => {});
  await h.subscribe();
  assert.equal(h.rabbit.hooks.length, 1);
});
