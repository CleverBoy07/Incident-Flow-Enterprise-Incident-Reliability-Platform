const assert = require('node:assert/strict');
const test = require('node:test');
const { JwtService } = require('@nestjs/jwt');
const { IncidentsGateway } = require('../dist/incidents/incidents.gateway.js');

const secret = 'realtime-test-secret';
const signed = (orgId, options) => new JwtService({ secret }).sign({ sub: `user-${orgId}`, email: `${orgId}@example.test`, orgId, role: 'RESPONDER' }, options);
function gatewayWithMiddleware() {
  process.env.JWT_ACCESS_SECRET = secret;
  const gateway = new IncidentsGateway();
  let middleware;
  gateway.afterInit({ use: (fn) => { middleware = fn; } });
  return { gateway, middleware };
}

test('socket authentication derives the organization room from a valid JWT', () => {
  const { middleware } = gatewayWithMiddleware();
  const joined = [];
  const socket = { handshake: { auth: { token: signed('org-a') } }, data: {}, join: (room) => joined.push(room) };
  let error; middleware(socket, (value) => { error = value; });
  assert.equal(error, undefined); assert.deepEqual(joined, ['organization:org-a']); assert.equal(socket.data.user.orgId, 'org-a');
});

test('socket authentication rejects missing, invalid, and expired tokens without joining a room', () => {
  const { middleware } = gatewayWithMiddleware();
  for (const token of [undefined, 'not-a-jwt', signed('org-a', { expiresIn: -1 })]) {
    const joined = []; const socket = { handshake: { auth: token ? { token } : {} }, data: {}, join: (room) => joined.push(room) };
    let error; middleware(socket, (value) => { error = value; });
    assert.equal(error.message, 'unauthorized'); assert.deepEqual(joined, []);
  }
});

test('incident events are emitted only to the originating organization room with minimized payloads', () => {
  const { gateway } = gatewayWithMiddleware(); const sent = [];
  gateway.server = { to: (room) => ({ emit: (event, payload) => sent.push({ room, event, payload }) }) };
  gateway.emitIncidentCreated({ id: 'incident-a', organizationId: 'org-a', serviceId: 'service-a', title: 'Latency', description: 'Requests are slow', severity: 'SEV2', status: 'OPEN', startedAt: new Date(), createdAt: new Date(), updatedAt: new Date() });
  gateway.emitIncidentCommentAdded({ id: 'comment-a', organizationId: 'org-a', incidentId: 'incident-a', authorUserId: 'user-a', message: 'Investigating', createdAt: new Date() });
  assert.deepEqual(sent.map(({ room, event }) => ({ room, event })), [{ room: 'organization:org-a', event: 'incident.created' }, { room: 'organization:org-a', event: 'incident.comment.added' }]);
  assert.equal('organizationId' in sent[0].payload, false);
});
