/**
 * Billing webhook processing against a DISPOSABLE PostgreSQL database with the
 * billing migration applied:  INTEGRATION_BILLING_DATABASE_URL=...?schema=billing
 * Skipped when unset. Deletes rows for its own test organizations.
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('../../generated/prisma');
const { BillingService } = require('../../dist/billing/billing.service');

const url = process.env.INTEGRATION_BILLING_DATABASE_URL;

test.describe('billing webhooks (real PostgreSQL)', { skip: !url && 'set INTEGRATION_BILLING_DATABASE_URL' }, () => {
  let prisma;
  let billing;
  const org = `itest-org-${randomUUID().slice(0, 8)}`;
  const charged = (eventId, occurredAt, paymentId) => ({
    eventId, type: 'subscription.charged', occurredAt, organizationId: org, subscriptionId: `sub-${org}`, status: 'ACTIVE',
    currentPeriodEnd: new Date(occurredAt.getTime() + 30 * 864e5),
    payment: { id: paymentId, amountMinor: 249900, currency: 'INR', status: 'SUCCEEDED', paidAt: occurredAt },
  });

  test.before(async () => {
    prisma = new PrismaClient({ datasources: { db: { url } } });
    billing = new BillingService(prisma);
  });
  test.after(async () => {
    await prisma.payment.deleteMany({ where: { organizationId: org } });
    await prisma.webhookEvent.deleteMany({ where: { organizationId: org } });
    await prisma.billingAccount.deleteMany({ where: { organizationId: org } });
    await prisma.$disconnect();
  });

  test('first touch starts a trial', async () => {
    const ent = await billing.entitlement(org);
    assert.equal(ent.reason, 'trial');
    assert.ok(ent.trialDaysLeft >= 13);
  });

  test('concurrent duplicate deliveries of one event are applied exactly once (unique ledger)', async () => {
    const event = charged(`evt-${randomUUID()}`, new Date(), `pay-${randomUUID()}`);
    const outcomes = await Promise.all(Array.from({ length: 5 }, () => billing.applyEvent('RAZORPAY', event)));
    assert.equal(outcomes.filter((o) => o.outcome === 'PROCESSED').length, 1);
    assert.equal(outcomes.filter((o) => o.outcome === 'DUPLICATE').length, 4);
    assert.equal(await prisma.payment.count({ where: { organizationId: org } }), 1);
    assert.equal((await billing.entitlement(org)).reason, 'subscribed');
  });

  test('an older event delivered late does not override newer state', async () => {
    await billing.applyEvent('RAZORPAY', { eventId: `evt-${randomUUID()}`, type: 'subscription.halted', occurredAt: new Date(Date.now() + 60_000), organizationId: org, subscriptionId: `sub-${org}`, status: 'EXPIRED' });
    const late = await billing.applyEvent('RAZORPAY', charged(`evt-${randomUUID()}`, new Date(Date.now() - 864e5), `pay-${randomUUID()}`));
    assert.equal(late.outcome, 'STALE');
    assert.equal((await prisma.billingAccount.findUnique({ where: { organizationId: org } })).status, 'EXPIRED');
    assert.equal((await billing.entitlement(org)).active, false);
  });

  test('a failure mid-apply rolls back the ledger row, so the provider retry is processed', async () => {
    const event = charged(`evt-${randomUUID()}`, new Date(Date.now() + 120_000), `pay-${randomUUID()}`);
    event.payment.amountMinor = 2 ** 40; // overflows INT4 → the payment insert fails inside the transaction
    await assert.rejects(billing.applyEvent('RAZORPAY', event));
    assert.equal(await prisma.webhookEvent.count({ where: { eventId: event.eventId } }), 0);
    event.payment.amountMinor = 249900;
    assert.equal((await billing.applyEvent('RAZORPAY', event)).outcome, 'PROCESSED');
  });
});
