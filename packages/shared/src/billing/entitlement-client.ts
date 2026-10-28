import { createLogger } from '../logging/logger';
import { metrics } from '../observability/metrics';

export type EntitlementDecision = {
  active: boolean;
  /** false when billing was unreachable and the check failed open. */
  checked: boolean;
  reason?: string;
  status?: string;
};

type CacheEntry = { decision: EntitlementDecision; expiresAt: number };

/**
 * Asks billing-service whether an organization may perform paid actions.
 *
 * - No BILLING_SERVICE_BASE_URL → billing disabled (self-hosted): always active.
 * - Billing unreachable → fail OPEN: an outage of the billing system must never
 *   stop a customer from responding to a production incident. Logged + counted.
 * - Positive answers are cached 60 s, negative ones 15 s so a fresh payment
 *   unlocks quickly.
 */
export class EntitlementClient {
  private readonly logger = createLogger('entitlement-client');
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    private readonly options: { baseUrl?: string; token?: string; fetchImpl?: typeof fetch; positiveTtlMs?: number; negativeTtlMs?: number } = {},
  ) {}

  private get baseUrl() {
    return (this.options.baseUrl ?? process.env.BILLING_SERVICE_BASE_URL)?.replace(/\/$/, '');
  }

  async check(organizationId: string): Promise<EntitlementDecision> {
    const baseUrl = this.baseUrl;
    if (!baseUrl) return { active: true, checked: false, reason: 'billing_disabled' };

    const cached = this.cache.get(organizationId);
    if (cached && cached.expiresAt > Date.now()) return cached.decision;

    try {
      const res = await (this.options.fetchImpl ?? fetch)(`${baseUrl}/billing/internal/entitlements/${encodeURIComponent(organizationId)}`, {
        headers: { 'x-billing-service-token': this.options.token ?? process.env.BILLING_SERVICE_TOKEN ?? '' },
        signal: AbortSignal.timeout(2_000),
      });
      if (!res.ok) throw new Error(`billing responded ${res.status}`);
      const body = (await res.json()) as { active: boolean; reason?: string; status?: string };
      const decision: EntitlementDecision = { active: Boolean(body.active), checked: true, reason: body.reason, status: body.status };
      const ttl = decision.active ? this.options.positiveTtlMs ?? 60_000 : this.options.negativeTtlMs ?? 15_000;
      this.cache.set(organizationId, { decision, expiresAt: Date.now() + ttl });
      if (this.cache.size > 10_000) this.cache.delete(this.cache.keys().next().value as string);
      metrics.entitlementChecks.inc({ outcome: decision.active ? 'active' : 'inactive' });
      return decision;
    } catch (error) {
      metrics.entitlementChecks.inc({ outcome: 'fail_open' });
      this.logger.warn({ organizationId, error: error instanceof Error ? error.message : String(error) }, 'Entitlement check failed; allowing (fail-open)');
      return { active: true, checked: false, reason: 'billing_unavailable' };
    }
  }
}

/** User-facing message for HTTP 402 responses. */
export function paymentRequiredMessage(reason?: string): string {
  switch (reason) {
    case 'trial_ended':
      return 'Your free trial has ended. Subscribe to keep declaring incidents and running AI investigations. Your existing data is still available.';
    case 'payment_failed':
      return 'Your subscription payment failed. Update your payment method to restore full access. Your existing data is still available.';
    default:
      return 'Your subscription is not active. Subscribe to restore full access. Your existing data is still available.';
  }
}
