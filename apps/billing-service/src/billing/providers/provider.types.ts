export type ProviderName = 'RAZORPAY' | 'STRIPE';
export type TargetStatus = 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';

/** Provider-neutral view of one webhook event. */
export type NormalizedEvent = {
  eventId: string;
  type: string;
  occurredAt: Date;
  organizationId?: string;
  subscriptionId?: string;
  customerId?: string;
  /** New subscription status, when the event changes it. */
  status?: TargetStatus;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
  payment?: {
    id: string;
    amountMinor: number;
    currency: string;
    status: 'SUCCEEDED' | 'FAILED';
    paidAt: Date;
    invoiceUrl?: string;
  };
};

export type CheckoutInput = {
  organizationId: string;
  email: string;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
};

export interface BillingProviderAdapter {
  readonly name: ProviderName;
  readonly currency: 'INR' | 'USD';
  isConfigured(): boolean;
  /** Creates an autopay subscription and returns the hosted page to authorize it. */
  createCheckout(input: CheckoutInput): Promise<{ url: string; subscriptionId?: string }>;
  cancelAtPeriodEnd(subscriptionId: string): Promise<void>;
  /** Hosted page where the customer updates the payment method, if supported. */
  managementUrl(customerId: string | null, subscriptionId: string | null, returnUrl: string): Promise<string | null>;
  /** Throws if the signature is missing, wrong, or stale. */
  verifyWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): void;
  parseWebhook(rawBody: Buffer, headers: Record<string, string | string[] | undefined>): NormalizedEvent;
}

export class ProviderNotConfiguredError extends Error {}
export class WebhookSignatureError extends Error {}
export class ProviderRequestError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export function header(headers: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const value = headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}
