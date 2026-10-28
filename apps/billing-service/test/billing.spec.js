const assert = require('node:assert/strict');
const test = require('node:test');
const { BillingService } = require('../dist/billing/billing.service');

const owner = { sub: 'u1', orgId: 'org_a', email: 'o@a.test', role: 'OWNER' };
const account = (over = {}) => ({ organizationId: 'org_a', status: 'TRIALING', trialEndsAt: new Date(Date.now() + 864e5), provider: null, providerSubscriptionId: null, providerCustomerId: null, currentPeriodEnd: null, graceUntil: null, cancelAtPeriodEnd: false, ...over });
const prismaWith = (acct, updates = []) => ({
  billingAccount: { upsert: async () => acct, update: async ({ data }) => { updates.push(data); return { ...acct, ...data }; } },
  payment: { findMany: async () => [] },
});

test('only the owner can start checkout or cancel; admins can view; responders cannot', async () => {
  const billing = new BillingService(prismaWith(account()));
  await assert.rejects(billing.startCheckout({ ...owner, role: 'ADMIN' }, 'STRIPE'), (e) => e.status === 403);
  await assert.rejects(billing.cancel({ ...owner, role: 'ADMIN' }), (e) => e.status === 403);
  await assert.rejects(billing.summary({ ...owner, role: 'RESPONDER' }), (e) => e.status === 403);
  const summary = await billing.summary({ ...owner, role: 'ADMIN' });
  assert.equal(summary.entitlement.reason, 'trial');
});

test('checkout is refused when the provider is not configured (no fake success)', async () => {
  delete process.env.RAZORPAY_KEY_ID;
  const billing = new BillingService(prismaWith(account()));
  await assert.rejects(billing.startCheckout(owner, 'RAZORPAY'), (e) => e.status === 503 && /not configured/.test(e.message));
});

test('a second subscription cannot be started while one is live', async () => {
  const billing = new BillingService(prismaWith(account({ status: 'ACTIVE', provider: 'STRIPE', providerSubscriptionId: 'sub_1' })));
  billing.providers.STRIPE = { isConfigured: () => true, currency: 'USD' };
  await assert.rejects(billing.startCheckout(owner, 'STRIPE'), (e) => e.status === 409);
});

test('checkout returns the hosted autopay page and remembers the provider subscription', async () => {
  const updates = [];
  const billing = new BillingService(prismaWith(account(), updates));
  let input;
  billing.providers.RAZORPAY = { isConfigured: () => true, currency: 'INR', createCheckout: async (i) => { input = i; return { url: 'https://rzp.io/i/x', subscriptionId: 'sub_new' }; } };
  const result = await billing.startCheckout(owner, 'RAZORPAY');
  assert.equal(result.url, 'https://rzp.io/i/x');
  assert.equal(input.organizationId, 'org_a');
  assert.match(input.successUrl, /\/admin\/billing\?checkout=success$/);
  assert.deepEqual(updates[0], { provider: 'RAZORPAY', providerSubscriptionId: 'sub_new', currency: 'INR' });
});

test('cancel sets cancel-at-period-end; access continues until the period ends', async () => {
  const updates = [];
  const end = new Date(Date.now() + 10 * 864e5);
  const billing = new BillingService(prismaWith(account({ status: 'ACTIVE', provider: 'STRIPE', providerSubscriptionId: 'sub_1', currentPeriodEnd: end }), updates));
  let cancelled;
  billing.providers.STRIPE = { cancelAtPeriodEnd: async (id) => { cancelled = id; } };
  const result = await billing.cancel(owner);
  assert.equal(cancelled, 'sub_1');
  assert.deepEqual(updates[0], { cancelAtPeriodEnd: true });
  assert.equal(result.accessUntil, end);
});

test('platform trial extension refuses paying customers and bounds the days', async () => {
  const billing = new BillingService(prismaWith(account({ status: 'ACTIVE', providerSubscriptionId: 's' })));
  await assert.rejects(billing.extendTrial('org_a', 7), (e) => e.status === 409);
  await assert.rejects(new BillingService(prismaWith(account())).extendTrial('org_a', 365), (e) => e.status === 400);
  const extended = await new BillingService(prismaWith(account())).extendTrial('org_a', 7);
  assert.equal(extended.status, 'TRIALING');
});

test('platform list endpoints accept absent or malformed limits instead of failing', async () => {
  const { BillingPlatformController } = require('../dist/billing/billing.controller');
  const seen = [];
  const controller = new BillingPlatformController({ platformWebhooks: async (l) => { seen.push(l); return []; }, platformPayments: async (l) => { seen.push(l); return []; } });
  await controller.webhooks(undefined);
  await controller.webhooks('25');
  await controller.payments('abc');
  assert.deepEqual(seen, [undefined, 25, undefined]);
});
