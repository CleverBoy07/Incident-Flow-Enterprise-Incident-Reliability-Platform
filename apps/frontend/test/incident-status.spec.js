const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

test('UI transition table matches the server state machine exactly', async () => {
  const { STATUS_TRANSITIONS } = await import('../src/lib/incident-status.js');
  const server = fs.readFileSync(path.join(__dirname, '../../incident-service/src/incidents/incidents.service.ts'), 'utf8');
  const block = server.slice(server.indexOf('STATUS_TRANSITIONS'), server.indexOf('};', server.indexOf('STATUS_TRANSITIONS')));
  for (const [from, to] of Object.entries(STATUS_TRANSITIONS)) {
    const match = block.match(new RegExp(`${from}: \\[([^\\]]*)\\]`));
    assert.ok(match, `server table lists ${from}`);
    const serverTargets = match[1].split(',').map((s) => s.trim().replace(/'/g, '')).filter(Boolean);
    assert.deepEqual(to, serverTargets, `transitions from ${from}`);
  }
});

test('activity entries are described in plain language', async () => {
  const { describeActivity, nextStatuses } = await import('../src/lib/incident-status.js');
  assert.deepEqual(describeActivity({ action: 'INCIDENT_STATUS_CHANGED', metadata: { from: 'OPEN', to: 'RESOLVED', note: 'rolled back' } }), { label: 'Status changed', detail: 'OPEN → RESOLVED — rolled back' });
  assert.deepEqual(nextStatuses('CLOSED'), []);
});
