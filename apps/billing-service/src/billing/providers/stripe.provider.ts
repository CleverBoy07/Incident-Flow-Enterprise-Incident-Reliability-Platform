import { createHmac, timingSafeEqual } from 'crypto';
import {
  BillingProviderAdapter,
  CheckoutInput,
  NormalizedEvent,
  ProviderNotConfiguredError,
  ProviderRequestError,
  TargetStatus,
  WebhookSignatureError,
  header,
} from './provider.types';

const API = 'https://api.stripe.com/v1';
const SIGNATURE_TOLERANCE_SECONDS = 300;

/**
 * Stripe Checkout in subscription mode. Stripe stores the payment method and
 * charges it automatically every period (autopay); the Billing Portal lets the
 * customer change cards or cancel.
 */
export class StripeProvider implements BillingProviderAdapter {
  readonly name = 'STRIPE' as const;
  readonly currency = 'USD' as const;

  constructor(private readonly http: typeof fetch = fetch, private readonly nowSeconds = () => Math.floor(Date.now() / 1000)) {}

  private get cfg() {
    return {
      secretKey: process.env.STRIPE_SECRET_KEY,
      priceId: process.env.STRIPE_PRICE_ID,
      webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
    };
  }

  isConfigured(): boolean {
    const c = this.cfg;
    return Boolean(c.secretKey && c.priceId && c.webhookSecret);
  }

  private async call(path: string, params: Record<string, string>, idempotencyKey?: string): Promise<Record<string, unknown>> {
    if (!this.isConfigured()) throw new ProviderNotConfiguredError('Stripe is not configured');
    const res = await this.http(`${API}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.cfg.secretKey}`,
        'content-type': 'application/x-www-form-urlencoded',
        ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {}),
      },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const message = (json.error as { message?: string } | undefined)?.message ?? `HTTP ${res.status}`;
      throw new ProviderRequestError(`Stripe request failed: ${message}`, res.status);
    }
    return json;
  }

  async createCheckout(input: CheckoutInput) {
    const session = await this.call(
      '/checkout/sessions',
      {
        mode: 'subscription',
        'line_items[0][price]': this.cfg.priceId!,
        'line_items[0][quantity]': '1',
        client_reference_id: input.organizationId,
        customer_email: input.email,
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        'metadata[organizationId]': input.organizationId,
        'subscription_data[metadata][organizationId]': input.organizationId,
      },
      input.idempotencyKey,
    );
    if (typeof session.url !== 'string') throw new ProviderRequestError('Stripe did not return a checkout URL');
    return { url: session.url };
  }

  async cancelAtPeriodEnd(subscriptionId: string) {
    await this.call(`/subscriptions/${encodeURIComponent(subscriptionId)}`, { cancel_at_period_end: 'true' });
  }

  async managementUrl(customerId: string | null, _subscriptionId: string | null, returnUrl: string) {
    if (!customerId) return null;
    const portal = await this.call('/billing_portal/sessions', { customer: customerId, return_url: returnUrl });
    return typeof portal.url === 'string' ? portal.url : null;
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
    const secret = this.cfg.webhookSecret;
    const signature = header(headers, 'stripe-signature');
    if (!secret) throw new ProviderNotConfiguredError('Stripe webhook secret is not configured');
    if (!signature) throw new WebhookSignatureError('missing Stripe signature');
    const parts = signature.split(',').map((p) => p.split('=') as [string, string]);
    const timestamp = Number(parts.find(([k]) => k === 't')?.[1]);
    const candidates = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
    if (!Number.isFinite(timestamp) || candidates.length === 0) throw new WebhookSignatureError('malformed Stripe signature');
    // Replay protection: reject events signed too long ago.
    if (Math.abs(this.nowSeconds() - timestamp) > SIGNATURE_TOLERANCE_SECONDS) throw new WebhookSignatureError('stale Stripe signature');
    const expected = Buffer.from(createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex'));
    const ok = candidates.some((candidate) => {
      const b = Buffer.from(candidate);
      return b.length === expected.length && timingSafeEqual(expected, b);
    });
    if (!ok) throw new WebhookSignatureError('invalid Stripe signature');
  }

  parseWebhook(rawBody: Buffer): NormalizedEvent {
    const event = JSON.parse(rawBody.toString('utf8')) as StripeEvent;
    const obj = event.data.object;
    const normalized: NormalizedEvent = { eventId: event.id, type: event.type, occurredAt: new Date(event.created * 1000) };

    if (event.type === 'checkout.session.completed') {
      normalized.organizationId = obj.client_reference_id ?? obj.metadata?.organizationId;
      normalized.subscriptionId = str(obj.subscription);
      normalized.customerId = str(obj.customer);
      if (obj.mode === 'subscription' && obj.payment_status === 'paid') normalized.status = 'ACTIVE';
      return normalized;
    }

    if (event.type.startsWith('customer.subscription.')) {
      normalized.organizationId = obj.metadata?.organizationId;
      normalized.subscriptionId = obj.id;
      normalized.customerId = str(obj.customer);
      normalized.cancelAtPeriodEnd = Boolean(obj.cancel_at_period_end);
      const end = obj.current_period_end ?? obj.items?.data?.[0]?.current_period_end;
      if (end) normalized.currentPeriodEnd = new Date(end * 1000);
      const map: Record<string, TargetStatus | undefined> = {
        active: 'ACTIVE',
        trialing: 'ACTIVE',
        past_due: 'PAST_DUE',
        unpaid: 'EXPIRED',
        canceled: 'EXPIRED',
        incomplete_expired: 'EXPIRED',
        paused: 'EXPIRED',
      };
      normalized.status = event.type === 'customer.subscription.deleted' ? 'EXPIRED' : map[obj.status ?? ''];
      return normalized;
    }

    if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
      const failed = event.type === 'invoice.payment_failed';
      normalized.subscriptionId = str(obj.subscription) ?? str(obj.parent?.subscription_details?.subscription);
      normalized.customerId = str(obj.customer);
      normalized.organizationId = obj.subscription_details?.metadata?.organizationId ?? obj.parent?.subscription_details?.metadata?.organizationId;
      normalized.status = failed ? 'PAST_DUE' : 'ACTIVE';
      const periodEnd = obj.lines?.data?.[0]?.period?.end;
      if (!failed && periodEnd) normalized.currentPeriodEnd = new Date(periodEnd * 1000);
      normalized.payment = {
        id: obj.id,
        amountMinor: failed ? obj.amount_due ?? 0 : obj.amount_paid ?? 0,
        currency: (obj.currency ?? 'usd').toUpperCase(),
        status: failed ? 'FAILED' : 'SUCCEEDED',
        paidAt: new Date((obj.status_transitions?.paid_at ?? event.created) * 1000),
        invoiceUrl: obj.hosted_invoice_url ?? undefined,
      };
      return normalized;
    }
    return normalized;
  }
}

const str = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : value && typeof value === 'object' && 'id' in value ? String((value as { id: unknown }).id) : undefined;

type StripeEvent = {
  id: string;
  type: string;
  created: number;
  data: {
    object: {
      id: string;
      mode?: string;
      payment_status?: string;
      status?: string;
      client_reference_id?: string;
      customer?: unknown;
      subscription?: unknown;
      metadata?: Record<string, string>;
      cancel_at_period_end?: boolean;
      current_period_end?: number;
      items?: { data?: Array<{ current_period_end?: number }> };
      amount_paid?: number;
      amount_due?: number;
      currency?: string;
      hosted_invoice_url?: string | null;
      status_transitions?: { paid_at?: number | null };
      lines?: { data?: Array<{ period?: { end?: number } }> };
      subscription_details?: { metadata?: Record<string, string> };
      parent?: { subscription_details?: { subscription?: unknown; metadata?: Record<string, string> } };
    };
  };
};
