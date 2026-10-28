const assert = require('node:assert/strict');
const test = require('node:test');
const { entitlementFor } = require('../dist/billing/entitlement');

const DAY = 864e5;
const now = new Date('2026-11-01T00:00:00Z');
const at = (days) => new Date(now.getTime() + days * DAY);
const base = { trialEndsAt: at(5), currentPeriodEnd: null, graceUntil: null };

test('trial is active until it ends, with days left', () => {
  assert.deepEqual(entitlementFor({ ...base, status: 'TRIALING' }, now), { active: true, status: 'TRIALING', reason: 'trial', accessUntil: at(5).toISOString(), trialDaysLeft: 5 });
  const ended = entitlementFor({ ...base, status: 'TRIALING', trialEndsAt: at(-1) }, now);
  assert.equal(ended.active, false);
  assert.equal(ended.reason, 'trial_ended');
});

test('active subscription renews automatically, with a safety stop if renewals stop arriving', () => {
  assert.equal(entitlementFor({ ...base, status: 'ACTIVE', currentPeriodEnd: at(20) }, now).active, true);
  assert.equal(entitlementFor({ ...base, status: 'ACTIVE', currentPeriodEnd: at(-3) }, now).active, true, 'within grace');
  assert.equal(entitlementFor({ ...base, status: 'ACTIVE', currentPeriodEnd: at(-30) }, now).active, false, 'no renewal for a month');
});

test('failed autopay keeps access during the grace window only', () => {
  assert.equal(entitlementFor({ ...base, status: 'PAST_DUE', graceUntil: at(2) }, now).reason, 'grace');
  assert.equal(entitlementFor({ ...base, status: 'PAST_DUE', graceUntil: at(-1) }, now).active, false);
});

test('cancelled subscriptions keep access until the paid period ends', () => {
  assert.equal(entitlementFor({ ...base, status: 'CANCELLED', currentPeriodEnd: at(10) }, now).active, true);
  assert.equal(entitlementFor({ ...base, status: 'CANCELLED', currentPeriodEnd: at(-1) }, now).active, false);
  assert.equal(entitlementFor({ ...base, status: 'EXPIRED' }, now).active, false);
});
