import { BadRequestException, ConflictException, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createLogger } from '@incident/shared';
import { BillingProvider, Prisma, SubscriptionStatus } from '../../generated/prisma';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/auth-user.interface';
import { entitlementFor } from './entitlement';
import { PLAN } from './plan';
import { RazorpayProvider } from './providers/razorpay.provider';
import { StripeProvider } from './providers/stripe.provider';
import {
  BillingProviderAdapter,
  NormalizedEvent,
  ProviderName,
  ProviderNotConfiguredError,
  ProviderRequestError,
  WebhookSignatureError,
} from './providers/provider.types';

const DAY = 24 * 3600 * 1000;
type Headers = Record<string, string | string[] | undefined>;

@Injectable()
export class BillingService {
  private readonly logger = createLogger('billing-service');
  providers: Record<ProviderName, BillingProviderAdapter> = {
    RAZORPAY: new RazorpayProvider(),
    STRIPE: new StripeProvider(),
  };

  constructor(private readonly prisma: PrismaService) {}

  /** First touch creates the account and starts the free trial. */
  async ensureAccount(organizationId: string) {
    return this.prisma.billingAccount.upsert({
      where: { organizationId },
      create: { organizationId, trialEndsAt: new Date(Date.now() + PLAN.trialDays * DAY) },
      update: {},
    });
  }

  async entitlement(organizationId: string) {
    return entitlementFor(await this.ensureAccount(organizationId));
  }

  async summary(user: AuthUser) {
    this.requireRole(user, ['OWNER', 'ADMIN']);
    const account = await this.ensureAccount(user.orgId);
    const payments = await this.prisma.payment.findMany({
      where: { organizationId: user.orgId },
      orderBy: { paidAt: 'desc' },
      take: 24,
      select: { id: true, provider: true, amountMinor: true, currency: true, status: true, paidAt: true, invoiceUrl: true },
    });
    return {
      plan: { ...PLAN, prices: undefined, priceOptions: this.priceOptions() },
      account: {
        status: account.status,
        trialEndsAt: account.trialEndsAt,
        provider: account.provider,
        currency: account.currency,
        currentPeriodEnd: account.currentPeriodEnd,
        cancelAtPeriodEnd: account.cancelAtPeriodEnd,
        graceUntil: account.graceUntil,
        hasSubscription: this.hasLiveSubscription(account),
      },
      entitlement: entitlementFor(account),
      payments,
    };
  }

  /** Public pricing (landing page). */
  pricing() {
    return { name: PLAN.name, interval: PLAN.interval, trialDays: PLAN.trialDays, features: PLAN.features, priceOptions: this.priceOptions() };
  }

  private priceOptions() {
    return (['RAZORPAY', 'STRIPE'] as const).map((provider) => {
      const adapter = this.providers[provider];
      return {
        provider,
        currency: adapter.currency,
        amountMinor: PLAN.prices[adapter.currency],
        available: adapter.isConfigured(),
        methods: provider === 'RAZORPAY' ? 'UPI Autopay, cards, net banking (e-mandate)' : 'Cards (Visa, Mastercard, Amex), Apple Pay, Google Pay',
      };
    });
  }

  async startCheckout(user: AuthUser, provider: ProviderName) {
    this.requireRole(user, ['OWNER']);
    const adapter = this.providers[provider];
    if (!adapter) throw new BadRequestException('unknown provider');
    if (!adapter.isConfigured()) throw new ServiceUnavailableException(`${provider === 'RAZORPAY' ? 'Razorpay' : 'Stripe'} payments are not configured yet`);
    const account = await this.ensureAccount(user.orgId);
    if (this.hasLiveSubscription(account)) throw new ConflictException('this organization already has an active subscription');

    const appUrl = (process.env.APP_PUBLIC_URL ?? 'http://localhost').replace(/\/$/, '');
    try {
      const checkout = await adapter.createCheckout({
        organizationId: user.orgId,
        email: user.email,
        successUrl: `${appUrl}/admin/billing?checkout=success`,
        cancelUrl: `${appUrl}/admin/billing?checkout=cancelled`,
        // Same key within a minute: double clicks reuse one checkout session.
        idempotencyKey: `${user.orgId}-${provider}-${Math.floor(Date.now() / 60_000)}`,
      });
      if (checkout.subscriptionId) {
        await this.prisma.billingAccount.update({
          where: { organizationId: user.orgId },
          data: { provider, providerSubscriptionId: checkout.subscriptionId, currency: adapter.currency },
        });
      }
      this.logger.info({ organizationId: user.orgId, provider, event: 'checkout_started' }, 'Checkout started');
      return { url: checkout.url };
    } catch (error) {
      throw this.providerFailure(error);
    }
  }

  async cancel(user: AuthUser) {
    this.requireRole(user, ['OWNER']);
    const account = await this.ensureAccount(user.orgId);
    if (!account.provider || !account.providerSubscriptionId || !this.hasLiveSubscription(account)) {
      throw new BadRequestException('there is no active subscription to cancel');
    }
    try {
      await this.providers[account.provider].cancelAtPeriodEnd(account.providerSubscriptionId);
    } catch (error) {
      throw this.providerFailure(error);
    }
    // Access continues until the paid period ends; the provider confirms by webhook.
    await this.prisma.billingAccount.update({ where: { organizationId: user.orgId }, data: { cancelAtPeriodEnd: true } });
    this.logger.info({ organizationId: user.orgId, event: 'cancel_requested' }, 'Subscription set to cancel at period end');
    return { cancelAtPeriodEnd: true, accessUntil: account.currentPeriodEnd };
  }

  async managementUrl(user: AuthUser) {
    this.requireRole(user, ['OWNER']);
    const account = await this.ensureAccount(user.orgId);
    if (!account.provider) throw new BadRequestException('no payment provider on file');
    const appUrl = (process.env.APP_PUBLIC_URL ?? 'http://localhost').replace(/\/$/, '');
    try {
      const url = await this.providers[account.provider].managementUrl(account.providerCustomerId, account.providerSubscriptionId, `${appUrl}/admin/billing`);
      return { url };
    } catch (error) {
      throw this.providerFailure(error);
    }
  }

  // ---------------------------------------------------------------- webhooks

  async handleWebhook(providerName: ProviderName, rawBody: Buffer | undefined, headers: Headers) {
    const adapter = this.providers[providerName];
    if (!rawBody?.length) throw new BadRequestException('empty webhook body');
    try {
      adapter.verifyWebhook(rawBody, headers);
    } catch (error) {
      if (error instanceof WebhookSignatureError) throw new BadRequestException(error.message);
      if (error instanceof ProviderNotConfiguredError) throw new ServiceUnavailableException(error.message);
      throw error;
    }
    let event: NormalizedEvent;
    try {
      event = adapter.parseWebhook(rawBody, headers);
    } catch {
      throw new BadRequestException('malformed webhook payload');
    }
    return this.applyEvent(providerName, event);
  }

  /**
   * Idempotent, order-safe application of one provider event. Runs in one
   * transaction with the ledger insert: if anything fails the ledger row rolls
   * back too and the provider's retry will process it again.
   */
  async applyEvent(provider: ProviderName, event: NormalizedEvent) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.webhookEvent.create({
          data: { provider, eventId: event.eventId, type: event.type, outcome: 'PROCESSING', organizationId: event.organizationId },
        });
        const account = await this.findAccount(tx, event);
        if (!account) {
          await tx.webhookEvent.update({ where: { provider_eventId: { provider, eventId: event.eventId } }, data: { outcome: 'IGNORED', detail: 'no matching organization' } });
          return { received: true, outcome: 'IGNORED' };
        }

        const data: Prisma.BillingAccountUpdateInput = {
          provider,
          currency: this.providers[provider].currency,
          ...(event.customerId ? { providerCustomerId: event.customerId } : {}),
          ...(event.subscriptionId ? { providerSubscriptionId: event.subscriptionId } : {}),
        };
        let outcome = 'PROCESSED';
        const fresh = !account.lastEventAt || event.occurredAt >= account.lastEventAt;
        if (event.status && fresh) {
          data.status = event.status as SubscriptionStatus;
          data.lastEventAt = event.occurredAt;
          if (event.status === 'PAST_DUE') {
            data.graceUntil = account.status === 'PAST_DUE' && account.graceUntil ? account.graceUntil : new Date(event.occurredAt.getTime() + PLAN.graceDays * DAY);
          } else {
            data.graceUntil = null;
          }
          if (event.status === 'CANCELLED') data.cancelAtPeriodEnd = true;
          if (event.status === 'ACTIVE' && event.cancelAtPeriodEnd === undefined) data.cancelAtPeriodEnd = false;
        } else if (event.status) {
          outcome = 'STALE';
        }
        if (fresh && event.currentPeriodEnd) data.currentPeriodEnd = event.currentPeriodEnd;
        if (fresh && event.cancelAtPeriodEnd !== undefined) data.cancelAtPeriodEnd = event.cancelAtPeriodEnd;

        await tx.billingAccount.update({ where: { organizationId: account.organizationId }, data });

        if (event.payment) {
          await tx.payment.upsert({
            where: { provider_providerPaymentId: { provider, providerPaymentId: event.payment.id } },
            create: {
              organizationId: account.organizationId,
              provider,
              providerPaymentId: event.payment.id,
              amountMinor: event.payment.amountMinor,
              currency: event.payment.currency,
              status: event.payment.status,
              paidAt: event.payment.paidAt,
              invoiceUrl: event.payment.invoiceUrl,
            },
            update: {},
          });
        }
        await tx.webhookEvent.update({
          where: { provider_eventId: { provider, eventId: event.eventId } },
          data: { outcome, organizationId: account.organizationId },
        });
        this.logger.info({ provider, eventId: event.eventId, type: event.type, organizationId: account.organizationId, outcome, status: data.status }, 'Billing webhook applied');
        return { received: true, outcome };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return { received: true, outcome: 'DUPLICATE' };
      }
      throw error;
    }
  }

  private async findAccount(tx: Prisma.TransactionClient, event: NormalizedEvent) {
    if (event.subscriptionId) {
      const bySub = await tx.billingAccount.findUnique({ where: { providerSubscriptionId: event.subscriptionId } });
      if (bySub) return bySub;
    }
    if (event.organizationId) {
      // The org id comes from metadata we set at checkout; create the account
      // if this is the first billing touch for that organization.
      return tx.billingAccount.upsert({
        where: { organizationId: event.organizationId },
        create: { organizationId: event.organizationId, trialEndsAt: new Date(Date.now() + PLAN.trialDays * DAY) },
        update: {},
      });
    }
    if (event.customerId) return tx.billingAccount.findFirst({ where: { providerCustomerId: event.customerId } });
    return null;
  }

  // ---------------------------------------------------------------- platform

  async platformAccounts(input: { status?: string; limit?: number }) {
    const status = Object.values(SubscriptionStatus).includes(input.status as SubscriptionStatus) ? (input.status as SubscriptionStatus) : undefined;
    const accounts = await this.prisma.billingAccount.findMany({
      where: status ? { status } : {},
      orderBy: { updatedAt: 'desc' },
      take: Math.min(Math.max(input.limit ?? 200, 1), 500),
    });
    return accounts.map((a) => ({ ...a, entitlement: entitlementFor(a) }));
  }

  async platformMetrics() {
    const [byStatus, payments30d, failed30d, trialsEndingSoon] = await Promise.all([
      this.prisma.billingAccount.groupBy({ by: ['status', 'currency'], _count: { _all: true } }),
      this.prisma.payment.groupBy({
        by: ['currency'],
        where: { status: 'SUCCEEDED', paidAt: { gte: new Date(Date.now() - 30 * DAY) } },
        _sum: { amountMinor: true },
        _count: { _all: true },
      }),
      this.prisma.payment.count({ where: { status: 'FAILED', paidAt: { gte: new Date(Date.now() - 30 * DAY) } } }),
      this.prisma.billingAccount.count({ where: { status: 'TRIALING', trialEndsAt: { gte: new Date(), lte: new Date(Date.now() + 7 * DAY) } } }),
    ]);
    const counts: Record<string, number> = {};
    const mrrMinor: Record<string, number> = { INR: 0, USD: 0 };
    for (const row of byStatus) {
      counts[row.status] = (counts[row.status] ?? 0) + row._count._all;
      if (row.status === 'ACTIVE' && row.currency && row.currency in PLAN.prices) {
        mrrMinor[row.currency] += row._count._all * PLAN.prices[row.currency as keyof typeof PLAN.prices];
      }
    }
    return {
      accountsByStatus: counts,
      // Estimate from active subscriptions × list price (excludes taxes/discounts).
      estimatedMrrMinor: mrrMinor,
      collectedLast30DaysMinor: Object.fromEntries(payments30d.map((p) => [p.currency, p._sum.amountMinor ?? 0])),
      paymentsLast30Days: payments30d.reduce((n, p) => n + p._count._all, 0),
      failedPaymentsLast30Days: failed30d,
      trialsEndingIn7Days: trialsEndingSoon,
    };
  }

  platformPayments(limit = 100) {
    return this.prisma.payment.findMany({ orderBy: { paidAt: 'desc' }, take: Math.min(Math.max(limit, 1), 500) });
  }

  platformWebhooks(limit = 100) {
    return this.prisma.webhookEvent.findMany({ orderBy: { receivedAt: 'desc' }, take: Math.min(Math.max(limit, 1), 500) });
  }

  async extendTrial(organizationId: string, days: number) {
    if (!Number.isInteger(days) || days < 1 || days > 90) throw new BadRequestException('days must be between 1 and 90');
    const account = await this.ensureAccount(organizationId);
    if (this.hasLiveSubscription(account)) throw new ConflictException('organization already has a paid subscription');
    const base = Math.max(Date.now(), account.trialEndsAt.getTime());
    const updated = await this.prisma.billingAccount.update({
      where: { organizationId },
      data: { status: 'TRIALING', trialEndsAt: new Date(base + days * DAY) },
    });
    this.logger.info({ organizationId, days, event: 'trial_extended' }, 'Trial extended by platform admin');
    return { ...updated, entitlement: entitlementFor(updated) };
  }

  // ---------------------------------------------------------------- helpers

  private hasLiveSubscription(account: { status: SubscriptionStatus; providerSubscriptionId: string | null; currentPeriodEnd: Date | null }) {
    if (account.status === 'ACTIVE' || account.status === 'PAST_DUE') return true;
    return account.status === 'CANCELLED' && Boolean(account.currentPeriodEnd && account.currentPeriodEnd > new Date());
  }

  private requireRole(user: AuthUser, roles: string[]) {
    if (!roles.includes(user.role)) {
      throw new ForbiddenException(roles.length === 1 ? 'only the organization owner can manage billing' : 'only owners and admins can view billing');
    }
  }

  private providerFailure(error: unknown) {
    if (error instanceof ProviderNotConfiguredError) return new ServiceUnavailableException(error.message);
    if (error instanceof ProviderRequestError) {
      this.logger.error({ error: error.message, status: error.status }, 'Payment provider request failed');
      return new ServiceUnavailableException('the payment provider rejected the request; please try again');
    }
    return error instanceof Error ? error : new Error(String(error));
  }
}
