const assert = require('node:assert/strict');
const test = require('node:test');
const { EntitlementClient } = require('../dist/billing/entitlement-client.js');

const reply = (body, status = 200, calls) => async (url, init) => { calls?.push({ url, init }); return { ok: status < 400, status, json: async () => body }; };

test('billing disabled (no base URL) means every organization is active', async () => {
  delete process.env.BILLING_SERVICE_BASE_URL;
  assert.deepEqual(await new EntitlementClient().check('org'), { active: true, checked: false, reason: 'billing_disabled' });
});

test('asks billing with the service token and caches the answer', async () => {
  const calls = [];
  const client = new EntitlementClient({ baseUrl: 'http://billing:4007', token: 'tok', fetchImpl: reply({ active: false, reason: 'trial_ended' }, 200, calls) });
  assert.deepEqual(await client.check('org_a'), { active: false, checked: true, reason: 'trial_ended', status: undefined });
  await client.check('org_a');
  assert.equal(calls.length, 1, 'second call served from cache');
  assert.equal(calls[0].url, 'http://billing:4007/billing/internal/entitlements/org_a');
  assert.equal(calls[0].init.headers['x-billing-service-token'], 'tok');
});

test('fails OPEN when billing is down or errors, so incident response is never blocked by billing', async () => {
  const down = new EntitlementClient({ baseUrl: 'http://billing:4007', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.equal((await down.check('org')).active, true);
  const error = new EntitlementClient({ baseUrl: 'http://billing:4007', fetchImpl: reply({}, 500) });
  assert.deepEqual(await error.check('org'), { active: true, checked: false, reason: 'billing_unavailable' });
});

test('negative answers expire quickly so a new payment unlocks access', async () => {
  let active = false;
  const client = new EntitlementClient({ baseUrl: 'http://b', negativeTtlMs: 1, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ active }) }) });
  assert.equal((await client.check('org')).active, false);
  active = true;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await client.check('org')).active, true);
});
