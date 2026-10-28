import { createHash, createHmac, timingSafeEqual } from 'crypto';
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

const API = 'https://api.razorpay.com/v1';

/**
 * Razorpay Subscriptions. The customer authorizes autopay (UPI Autopay, card
 * mandate, or e-NACH) on Razorpay's hosted page (`short_url`); Razorpay then
 * charges every cycle and reports each outcome by webhook.
 */
export class RazorpayProvider implements BillingProviderAdapter {
  readonly name = 'RAZORPAY' as const;
  readonly currency = 'INR' as const;

  constructor(private readonly http: typeof fetch = fetch) {}

  private get cfg() {
    return {
      keyId: process.env.RAZORPAY_KEY_ID,
      keySecret: process.env.RAZORPAY_KEY_SECRET,
      planId: process.env.RAZORPAY_PLAN_ID,
      webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET,
      totalCount: Number(process.env.RAZORPAY_TOTAL_COUNT ?? 120),
    };
  }

  isConfigured(): boolean {
    const c = this.cfg;
    return Boolean(c.keyId && c.keySecret && c.planId && c.webhookSecret);
  }

  private async call(path: string, body: unknown): Promise<Record<string, unknown>> {
    const c = this.cfg;
    if (!this.isConfigured()) throw new ProviderNotConfiguredError('Razorpay is not configured');
    const res = await this.http(`${API}${path}`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${c.keyId}:${c.keySecret}`).toString('base64')}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const description = (json.error as { description?: string } | undefined)?.description ?? `HTTP ${res.status}`;
      throw new ProviderRequestError(`Razorpay request failed: ${description}`, res.status);
    }
    return json;
  }

  async createCheckout(input: CheckoutInput) {
    const sub = await this.call('/subscriptions', {
      plan_id: this.cfg.planId,
      total_count: this.cfg.totalCount,
      quantity: 1,
      customer_notify: 1,
      notes: { organizationId: input.organizationId, email: input.email },
    });
    if (typeof sub.short_url !== 'string') throw new ProviderRequestError('Razorpay did not return a checkout URL');
    return { url: sub.short_url, subscriptionId: String(sub.id) };
  }

  async cancelAtPeriodEnd(subscriptionId: string) {
    await this.call(`/subscriptions/${encodeURIComponent(subscriptionId)}/cancel`, { cancel_at_cycle_end: 1 });
  }

  async managementUrl() {
    // Razorpay sends the customer authorization/update links by email/SMS.
    return null;
  }

  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>) {
    const secret = this.cfg.webhookSecret;
    const signature = header(headers, 'x-razorpay-signature');
    if (!secret) throw new ProviderNotConfiguredError('Razorpay webhook secret is not configured');
    if (!signature) throw new WebhookSignatureError('missing Razorpay signature');
    const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new WebhookSignatureError('invalid Razorpay signature');
  }

  parseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): NormalizedEvent {
    const body = JSON.parse(rawBody.toString('utf8')) as RazorpayWebhook;
    const sub = body.payload?.subscription?.entity;
    const pay = body.payload?.payment?.entity;
    const event: NormalizedEvent = {
      // Razorpay sends a unique id per event in this header; fall back to a
      // content hash so retries of the same delivery still deduplicate.
      eventId: header(headers, 'x-razorpay-event-id') ?? createHash('sha256').update(rawBody).digest('hex'),
      type: body.event,
      occurredAt: new Date((body.created_at ?? Math.floor(Date.now() / 1000)) * 1000),
      organizationId: sub?.notes?.organizationId ?? pay?.notes?.organizationId,
      subscriptionId: sub?.id ?? pay?.subscription_id ?? undefined,
      customerId: sub?.customer_id ?? pay?.customer_id ?? undefined,
    };
    if (sub?.current_end) event.currentPeriodEnd = new Date(sub.current_end * 1000);

    const statusByEvent: Record<string, TargetStatus> = {
      'subscription.activated': 'ACTIVE',
      'subscription.charged': 'ACTIVE',
      'subscription.resumed': 'ACTIVE',
      'subscription.pending': 'PAST_DUE',
      'subscription.halted': 'EXPIRED',
      'subscription.paused': 'EXPIRED',
      'subscription.completed': 'EXPIRED',
      'subscription.cancelled': 'CANCELLED',
    };
    event.status = statusByEvent[body.event];

    if (pay && (body.event === 'subscription.charged' || body.event === 'payment.failed')) {
      event.payment = {
        id: pay.id,
        amountMinor: pay.amount,
        currency: pay.currency,
        status: body.event === 'payment.failed' ? 'FAILED' : 'SUCCEEDED',
        paidAt: new Date((pay.created_at ?? body.created_at ?? Date.now() / 1000) * 1000),
        invoiceUrl: undefined,
      };
    }
    return event;
  }
}

type RazorpayWebhook = {
  event: string;
  created_at?: number;
  payload?: {
    subscription?: { entity: { id: string; status: string; current_end?: number; customer_id?: string; notes?: Record<string, string> } };
    payment?: {
      entity: {
        id: string;
        amount: number;
        currency: string;
        status: string;
        created_at?: number;
        subscription_id?: string;
        customer_id?: string;
        notes?: Record<string, string>;
      };
    };
  };
};
