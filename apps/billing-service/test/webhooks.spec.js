const assert = require('node:assert/strict');
const test = require('node:test');
const { BillingService } = require('../dist/billing/billing.service');
const { Prisma } = require('../generated/prisma');

/** Minimal in-memory stand-in for the Prisma calls applyEvent makes. */
function fakeDb() {
  const accounts = new Map();
  const events = new Map();
  const payments = new Map();
  const db = {
    accounts, events, payments,
    webhookEvent: {
      create: async ({ data }) => {
        const key = `${data.provider}:${data.eventId}`;
        if (events.has(key)) throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' });
        events.set(key, { ...data });
      },
      update: async ({ where, data }) => Object.assign(events.get(`${where.provider_eventId.provider}:${where.provider_eventId.eventId}`), data),
    },
    billingAccount: {
      findUnique: async ({ where }) => [...accounts.values()].find((a) => (where.providerSubscriptionId ? a.providerSubscriptionId === where.providerSubscriptionId : a.organizationId === where.organizationId)) ?? null,
      findFirst: async ({ where }) => [...accounts.values()].find((a) => a.providerCustomerId === where.providerCustomerId) ?? null,
      upsert: async ({ where, create }) => accounts.get(where.organizationId) ?? (accounts.set(where.organizationId, { status: 'TRIALING', graceUntil: null, lastEventAt: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, providerSubscriptionId: null, providerCustomerId: null, ...create }), accounts.get(where.organizationId)),
      update: async ({ where, data }) => Object.assign(accounts.get(where.organizationId), data),
    },
    payment: {
      upsert: async ({ where, create }) => {
        const key = `${where.provider_providerPaymentId.provider}:${where.provider_providerPaymentId.providerPaymentId}`;
        if (!payments.has(key)) payments.set(key, create);
        return payments.get(key);
      },
    },
  };
  // Transaction semantics: snapshot and restore on failure (rollback).
  db.$transaction = async (fn) => {
    const snapshot = [new Map([...accounts].map(([k, v]) => [k, { ...v }])), new Map(events), new Map(payments)];
    try {
      return await fn(db);
    } catch (error) {
      accounts.clear(); snapshot[0].forEach((v, k) => accounts.set(k, v));
      events.clear(); snapshot[1].forEach((v, k) => events.set(k, v));
      payments.clear(); snapshot[2].forEach((v, k) => payments.set(k, v));
      throw error;
    }
  };
  return db;
}

const ev = (overrides) => ({ eventId: 'e1', type: 'subscription.charged', occurredAt: new Date('2026-11-01T00:00:00Z'), organizationId: 'org_a', subscriptionId: 'sub_1', status: 'ACTIVE', currentPeriodEnd: new Date('2026-12-01T00:00:00Z'), ...overrides });

test('a successful charge activates the subscription and records the payment once', async () => {
  const db = fakeDb();
  const billing = new BillingService(db);
  const payment = { id: 'pay_1', amountMinor: 249900, currency: 'INR', status: 'SUCCEEDED', paidAt: new Date() };
  assert.equal((await billing.applyEvent('RAZORPAY', ev({ payment }))).outcome, 'PROCESSED');
  const account = db.accounts.get('org_a');
  assert.equal(account.status, 'ACTIVE');
  assert.equal(account.provider, 'RAZORPAY');
  assert.equal(account.currency, 'INR');
  assert.equal(account.providerSubscriptionId, 'sub_1');
  assert.equal(db.payments.size, 1);
});

test('duplicate webhook deliveries are acknowledged without reprocessing', async () => {
  const db = fakeDb();
  const billing = new BillingService(db);
  await billing.applyEvent('STRIPE', ev({}));
  db.accounts.get('org_a').status = 'EXPIRED'; // would be overwritten if reprocessed
  assert.equal((await billing.applyEvent('STRIPE', ev({}))).outcome, 'DUPLICATE');
  assert.equal(db.accounts.get('org_a').status, 'EXPIRED');
});

test('out-of-order events never roll the status back', async () => {
  const db = fakeDb();
  const billing = new BillingService(db);
  await billing.applyEvent('STRIPE', ev({ eventId: 'new', occurredAt: new Date('2026-11-05T00:00:00Z'), status: 'EXPIRED' }));
  const late = await billing.applyEvent('STRIPE', ev({ eventId: 'old', occurredAt: new Date('2026-11-01T00:00:00Z'), status: 'ACTIVE', payment: { id: 'in_old', amountMinor: 2900, currency: 'USD', status: 'SUCCEEDED', paidAt: new Date() } }));
  assert.equal(late.outcome, 'STALE');
  assert.equal(db.accounts.get('org_a').status, 'EXPIRED');
  assert.equal(db.payments.size, 1, 'late payment is still recorded');
});

test('failed autopay starts a grace window that repeated failures do not extend', async () => {
  const db = fakeDb();
  const billing = new BillingService(db);
  await billing.applyEvent('RAZORPAY', ev({ eventId: 'f1', status: 'PAST_DUE', occurredAt: new Date('2026-11-01T00:00:00Z') }));
  const firstGrace = db.accounts.get('org_a').graceUntil.getTime();
  await billing.applyEvent('RAZORPAY', ev({ eventId: 'f2', status: 'PAST_DUE', occurredAt: new Date('2026-11-03T00:00:00Z') }));
  assert.equal(db.accounts.get('org_a').graceUntil.getTime(), firstGrace);
  await billing.applyEvent('RAZORPAY', ev({ eventId: 'ok', status: 'ACTIVE', occurredAt: new Date('2026-11-04T00:00:00Z') }));
  assert.equal(db.accounts.get('org_a').graceUntil, null);
});

test('events that match no organization are acknowledged and ignored', async () => {
  const db = fakeDb();
  const result = await new BillingService(db).applyEvent('STRIPE', ev({ organizationId: undefined, subscriptionId: 'unknown', customerId: 'unknown' }));
  assert.equal(result.outcome, 'IGNORED');
  assert.equal(db.accounts.size, 0);
});

test('a failure while applying rolls back the ledger so the provider retry is processed', async () => {
  const db = fakeDb();
  const billing = new BillingService(db);
  const original = db.payment.upsert;
  db.payment.upsert = async () => { throw new Error('db blip'); };
  await assert.rejects(billing.applyEvent('STRIPE', ev({ payment: { id: 'in_1', amountMinor: 1, currency: 'USD', status: 'SUCCEEDED', paidAt: new Date() } })), /db blip/);
  assert.equal(db.events.size, 0);
  db.payment.upsert = original;
  assert.equal((await billing.applyEvent('STRIPE', ev({ payment: { id: 'in_1', amountMinor: 1, currency: 'USD', status: 'SUCCEEDED', paidAt: new Date() } }))).outcome, 'PROCESSED');
});

test('webhook endpoint rejects unsigned or tampered requests before touching the database', async () => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  const db = fakeDb();
  const billing = new BillingService(db);
  await assert.rejects(billing.handleWebhook('STRIPE', Buffer.from('{"id":"x"}'), { 'stripe-signature': 't=1,v1=00' }), (e) => e.status === 400);
  await assert.rejects(billing.handleWebhook('STRIPE', undefined, {}), (e) => e.status === 400);
  assert.equal(db.events.size, 0);
});
