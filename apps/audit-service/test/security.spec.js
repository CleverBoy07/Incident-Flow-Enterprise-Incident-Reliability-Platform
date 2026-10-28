const assert = require('node:assert/strict');
const test = require('node:test');
const { AuditController } = require('../dist/audit/audit.controller.js');

test('audit controller uses authenticated organization scope', async () => {
  let query;
  const controller = new AuditController({
    list: async (value) => { query = value; return {}; },
  });

  await controller.list({ orgId: 'authenticated-org', role: 'ADMIN' }, { organizationId: 'attacker-org' });
  assert.equal(query.organizationId, 'authenticated-org');
});

test('audit log is restricted to owners and admins', () => {
  const controller = new AuditController({ list: async () => ({}) });
  assert.throws(() => controller.list({ orgId: 'org', role: 'VIEWER' }, {}), /only owners and admins/);
  assert.throws(() => controller.list({ orgId: 'org', role: 'RESPONDER' }, {}), /only owners and admins/);
});
