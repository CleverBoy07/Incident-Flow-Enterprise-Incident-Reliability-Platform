const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { io } = require('socket.io-client');

const baseUrl = process.env.REALTIME_E2E_BASE_URL ?? 'http://nginx';
const waitFor = (promise, label) => new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), 8_000);
  promise.then(
    (value) => { clearTimeout(timeout); resolve(value); },
    (error) => { clearTimeout(timeout); reject(error); },
  );
});

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, options);
  const body = await response.json();
  assert.ok(response.ok, `${options.method ?? 'GET'} ${path} returned ${response.status}: ${JSON.stringify(body)}`);
  return body;
}

async function register(prefix) {
  const suffix = randomUUID().slice(0, 12);
  return request('/auth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${prefix}-${suffix}@example.test`, password: 'RealtimeTest!42', fullName: `${prefix} owner`, organizationName: `${prefix} organization`, organizationSlug: `${prefix}-${suffix}` }),
  });
}

function connect(token) {
  return io(`${baseUrl}/incidents`, { path: '/socket.io', auth: token ? { token } : {}, transports: ['websocket'] });
}

test('Nginx proxies authenticated tenant-isolated realtime incident events', async () => {
  const [a, b] = await Promise.all([register('realtime-a'), register('realtime-b')]);
  const tokenA = a.tokens.accessToken;
  const tokenB = b.tokens.accessToken;

  const unauthenticated = connect();
  await waitFor(new Promise((resolve) => unauthenticated.once('connect_error', resolve)), 'unauthenticated rejection');
  unauthenticated.disconnect();

  const clientA = connect(tokenA);
  const clientB = connect(tokenB);
  await Promise.all([
    waitFor(new Promise((resolve) => clientA.once('connect', resolve)), 'tenant A connection'),
    waitFor(new Promise((resolve) => clientB.once('connect', resolve)), 'tenant B connection'),
  ]);

  const service = await request('/services', {
    method: 'POST', headers: { authorization: `Bearer ${tokenA}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Realtime Service', slug: `realtime-${randomUUID().slice(0, 8)}` }),
  });
  const receivedA = waitFor(new Promise((resolve) => clientA.once('incident.created', resolve)), 'tenant A incident.created');
  let receivedB = false;
  clientB.once('incident.created', () => { receivedB = true; });
  const incident = await request('/incidents', {
    method: 'POST', headers: { authorization: `Bearer ${tokenA}`, 'content-type': 'application/json', 'x-idempotency-key': randomUUID() },
    body: JSON.stringify({ title: 'Realtime verification incident', description: 'A bounded local realtime verification incident.', severity: 'SEV3', serviceId: service.id }),
  });
  const created = await receivedA;
  assert.equal(created.id, incident.id);
  assert.equal('organizationId' in created, false);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(receivedB, false);

  clientA.disconnect();
  const reconnectedA = connect(tokenA);
  await waitFor(new Promise((resolve) => reconnectedA.once('connect', resolve)), 'tenant A reconnect');
  const updatedA = waitFor(new Promise((resolve) => reconnectedA.once('incident.updated', resolve)), 'tenant A incident.updated');
  await request(`/incidents/${incident.id}/status`, {
    method: 'PATCH', headers: { authorization: `Bearer ${tokenA}`, 'content-type': 'application/json' },
    body: JSON.stringify({ status: 'ACKNOWLEDGED' }),
  });
  assert.equal((await updatedA).id, incident.id);
  reconnectedA.disconnect();
  clientB.disconnect();
});
