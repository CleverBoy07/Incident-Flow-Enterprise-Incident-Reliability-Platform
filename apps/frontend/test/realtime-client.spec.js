const assert = require('node:assert/strict');
const test = require('node:test');

test('realtime client targets the incident namespace, supplies auth, and cleans up subscriptions', async () => {
  const { createIncidentRealtimeClient } = await import('../src/lib/realtime-client.js');
  const handlers = new Map(); let options; let disconnected = false;
  const socket = { on: (event, handler) => handlers.set(event, handler), off: (event, handler) => assert.equal(handlers.get(event), handler), disconnect: () => { disconnected = true; } };
  const events = [];
  let endpoint;
  const client = createIncidentRealtimeClient({ token: 'access-token', endpoint: 'http://localhost', onEvent: (event, payload) => events.push({ event, payload }), createSocket: (value, input) => { endpoint = value; options = input; return socket; } });
  assert.equal(endpoint, 'http://localhost/incidents');
  assert.equal(options.auth.token, 'access-token'); assert.equal(options.path, '/socket.io'); assert.deepEqual(options.transports, ['websocket', 'polling']);
  handlers.get('incident.updated')({ id: 'incident-1' }); assert.deepEqual(events, [{ event: 'incident.updated', payload: { id: 'incident-1' } }]);
  client.disconnect(); assert.equal(disconnected, true);
});

test('session-wide cleanup disconnects active realtime clients', async () => {
  const { createIncidentRealtimeClient, disconnectIncidentRealtimeClients } = await import('../src/lib/realtime-client.js');
  let disconnected = 0;
  const socket = { on() {}, off() {}, disconnect() { disconnected += 1; } };
  createIncidentRealtimeClient({ token: 'first', endpoint: 'http://localhost', onEvent() {}, createSocket: () => socket });
  createIncidentRealtimeClient({ token: 'second', endpoint: 'http://localhost', onEvent() {}, createSocket: () => socket });
  disconnectIncidentRealtimeClients();
  assert.equal(disconnected, 2);
});

test('after a reconnect the client asks views to resync instead of trusting stale state', async () => {
  const { createIncidentRealtimeClient } = await import('../src/lib/realtime-client.js');
  const handlers = new Map();
  const socket = { on: (e, h) => handlers.set(e, h), off() {}, disconnect() {} };
  const events = [];
  createIncidentRealtimeClient({ token: 't', endpoint: 'http://localhost', onEvent: (e) => events.push(e), createSocket: () => socket });
  handlers.get('connect')();
  assert.deepEqual(events, []);
  handlers.get('connect')();
  assert.deepEqual(events, ['resync']);
});

test('an unauthorized handshake refreshes the access token and reconnects with it', async () => {
  const { createIncidentRealtimeClient } = await import('../src/lib/realtime-client.js');
  const handlers = new Map();
  let reconnected = false;
  const socket = { auth: { token: 'expired' }, on: (e, h) => handlers.set(e, h), off() {}, disconnect() {}, connect() { reconnected = true; } };
  createIncidentRealtimeClient({ token: 'expired', endpoint: 'http://localhost', onEvent() {}, refreshToken: async () => 'fresh', createSocket: () => socket });
  await handlers.get('connect_error')(new Error('unauthorized'));
  assert.equal(socket.auth.token, 'fresh');
  assert.equal(reconnected, true);
});
