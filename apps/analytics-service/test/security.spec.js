const assert = require('node:assert/strict');
const test = require('node:test');
const { AnalyticsController } = require('../dist/analytics/analytics.controller.js');

test('analytics controller uses authenticated organization scope', async () => {
  let organizationId;
  const controller = new AnalyticsController({
    overview: async (value) => { organizationId = value; return {}; },
  });

  await controller.overview({ orgId: 'authenticated-org' }, 'attacker-org');
  assert.equal(organizationId, 'authenticated-org');
});