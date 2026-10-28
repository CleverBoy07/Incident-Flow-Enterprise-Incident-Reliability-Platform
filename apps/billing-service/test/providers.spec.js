const assert = require('node:assert/strict');
const test = require('node:test');
const { createHmac } = require('node:crypto');
const { RazorpayProvider } = require('../dist/billing/providers/razorpay.provider');
const { StripeProvider } = require('../dist/billing/providers/stripe.provider');

Object.assign(process.env, {
  RAZORPAY_KEY_ID: 'rzp_test_key', RAZORPAY_KEY_SECRET: 'rzp_secret', RAZORPAY_PLAN_ID: 'plan_123', RAZORPAY_WEBHOOK_SECRET: 'rzp_whsec',
  STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRICE_ID: 'price_123', STRIPE_WEBHOOK_SECRET: 'whsec_test',
});

const fakeFetch = (response, calls) => async (url, init) => {
  calls.push({ url, init });
  return { ok: true, status: 200, json: async () => response };
};

test('razorpay: checkout creates an autopay subscription tagged with the organization', async () => {
  const calls = [];
  const provider = new RazorpayProvider(fakeFetch({ id: 'sub_1', short_url: 'https://rzp.io/i/abc' }, calls));
  const result = await provider.createCheckout({ organizationId: 'org_a', email: 'o@a.test', successUrl: 's', cancelUrl: 'c', idempotencyKey: 'k' });
  assert.deepEqual(result, { url: 'https://rzp.io/i/abc', subscriptionId: 'sub_1' });
  assert.equal(calls[0].url, 'https://api.razorpay.com/v1/subscriptions');
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.plan_id, 'plan_123');
  assert.ok(body.total_count >= 12, 'recurring charges (autopay)');
  assert.equal(body.notes.organizationId, 'org_a');
  assert.match(calls[0].init.headers.authorization, /^Basic /);
});

test('razorpay: webhook signature must be the HMAC of the exact raw body', () => {
  const provider = new RazorpayProvider();
  const raw = Buffer.from(JSON.stringify({ event: 'subscription.charged' }));
  const good = createHmac('sha256', 'rzp_whsec').update(raw).digest('hex');
  assert.doesNotThrow(() => provider.verifyWebhook(raw, { 'x-razorpay-signature': good }));
  assert.throws(() => provider.verifyWebhook(raw, { 'x-razorpay-signature': good.replace(/.$/, '0') }), /invalid/);
  assert.throws(() => provider.verifyWebhook(Buffer.from(raw.toString() + ' '), { 'x-razorpay-signature': good }), /invalid/);
  assert.throws(() => provider.verifyWebhook(raw, {}), /missing/);
});

test('razorpay: charged event maps to ACTIVE with period end and a recorded payment', () => {
  const raw = Buffer.from(JSON.stringify({
    event: 'subscription.charged', created_at: 1_790_000_000,
    payload: {
      subscription: { entity: { id: 'sub_1', status: 'active', current_end: 1_792_000_000, customer_id: 'cust_1', notes: { organizationId: 'org_a' } } },
      payment: { entity: { id: 'pay_1', amount: 249900, currency: 'INR', status: 'captured', created_at: 1_790_000_000 } },
    },
  }));
  const e = new RazorpayProvider().parseWebhook(raw, { 'x-razorpay-event-id': 'evt_1' });
  assert.equal(e.eventId, 'evt_1');
  assert.equal(e.status, 'ACTIVE');
  assert.equal(e.organizationId, 'org_a');
  assert.equal(e.subscriptionId, 'sub_1');
  assert.equal(e.currentPeriodEnd.getTime(), 1_792_000_000_000);
  assert.deepEqual({ id: e.payment.id, amount: e.payment.amountMinor, status: e.payment.status }, { id: 'pay_1', amount: 249900, status: 'SUCCEEDED' });
});

test('razorpay: failed autopay (pending) and halted map to PAST_DUE and EXPIRED', () => {
  const p = new RazorpayProvider();
  const ev = (event) => p.parseWebhook(Buffer.from(JSON.stringify({ event, created_at: 1, payload: { subscription: { entity: { id: 's' } } } })), {});
  assert.equal(ev('subscription.pending').status, 'PAST_DUE');
  assert.equal(ev('subscription.halted').status, 'EXPIRED');
  assert.equal(ev('subscription.cancelled').status, 'CANCELLED');
});

const signStripe = (raw, t, secret = 'whsec_test') => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;

test('stripe: checkout session is a subscription with org metadata and an idempotency key', async () => {
  const calls = [];
  const provider = new StripeProvider(fakeFetch({ url: 'https://checkout.stripe.com/c/pay/cs_1' }, calls));
  const result = await provider.createCheckout({ organizationId: 'org_a', email: 'o@a.test', successUrl: 'https://app/s', cancelUrl: 'https://app/c', idempotencyKey: 'org_a-STRIPE-1' });
  assert.equal(result.url, 'https://checkout.stripe.com/c/pay/cs_1');
  const params = new URLSearchParams(calls[0].init.body);
  assert.equal(params.get('mode'), 'subscription');
  assert.equal(params.get('line_items[0][price]'), 'price_123');
  assert.equal(params.get('client_reference_id'), 'org_a');
  assert.equal(params.get('subscription_data[metadata][organizationId]'), 'org_a');
  assert.equal(calls[0].init.headers['idempotency-key'], 'org_a-STRIPE-1');
});

test('stripe: signature verification rejects tampering, wrong secrets, and replays', () => {
  const now = 1_790_000_000;
  const provider = new StripeProvider(fetch, () => now);
  const raw = '{"id":"evt_1","type":"invoice.paid"}';
  assert.doesNotThrow(() => provider.verifyWebhook(Buffer.from(raw), { 'stripe-signature': signStripe(raw, now) }));
  assert.throws(() => provider.verifyWebhook(Buffer.from(raw + 'x'), { 'stripe-signature': signStripe(raw, now) }), /invalid/);
  assert.throws(() => provider.verifyWebhook(Buffer.from(raw), { 'stripe-signature': signStripe(raw, now, 'whsec_other') }), /invalid/);
  assert.throws(() => provider.verifyWebhook(Buffer.from(raw), { 'stripe-signature': signStripe(raw, now - 3600) }), /stale/);
  assert.throws(() => provider.verifyWebhook(Buffer.from(raw), { 'stripe-signature': 'garbage' }), /malformed/);
});

test('stripe: subscription and invoice events normalize to statuses and payments', () => {
  const p = new StripeProvider();
  const parse = (o) => p.parseWebhook(Buffer.from(JSON.stringify(o)));
  const updated = parse({ id: 'e1', type: 'customer.subscription.updated', created: 100, data: { object: { id: 'sub_9', status: 'past_due', customer: 'cus_1', cancel_at_period_end: false, items: { data: [{ current_period_end: 200 }] }, metadata: { organizationId: 'org_a' } } } });
  assert.deepEqual([updated.status, updated.subscriptionId, updated.currentPeriodEnd.getTime(), updated.organizationId], ['PAST_DUE', 'sub_9', 200_000, 'org_a']);
  assert.equal(parse({ id: 'e2', type: 'customer.subscription.deleted', created: 100, data: { object: { id: 'sub_9', status: 'canceled' } } }).status, 'EXPIRED');
  const paid = parse({ id: 'e3', type: 'invoice.paid', created: 100, data: { object: { id: 'in_1', subscription: 'sub_9', amount_paid: 2900, currency: 'usd', hosted_invoice_url: 'https://inv', lines: { data: [{ period: { end: 300 } }] } } } });
  assert.deepEqual([paid.status, paid.payment.amountMinor, paid.payment.currency, paid.payment.invoiceUrl], ['ACTIVE', 2900, 'USD', 'https://inv']);
  assert.equal(parse({ id: 'e4', type: 'invoice.payment_failed', created: 100, data: { object: { id: 'in_2', subscription: 'sub_9', amount_due: 2900, currency: 'usd' } } }).payment.status, 'FAILED');
});
