import { PLAN } from './plan';

export type AccountState = {
  status: 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';
  trialEndsAt: Date;
  currentPeriodEnd: Date | null;
  graceUntil: Date | null;
};

export type Entitlement = {
  /** May the organization perform paid actions (create incidents, run AI, upload)? */
  active: boolean;
  status: AccountState['status'];
  reason: 'trial' | 'subscribed' | 'grace' | 'cancelled_until_period_end' | 'trial_ended' | 'payment_failed' | 'subscription_ended';
  /** When access ends if nothing changes (null = renews automatically). */
  accessUntil: string | null;
  trialDaysLeft: number | null;
};

const DAY = 24 * 3600 * 1000;

/**
 * Single source of truth for access. Reads are never blocked: an inactive
 * organization keeps read access to its data; only new paid actions stop.
 */
export function entitlementFor(account: AccountState, now = new Date()): Entitlement {
  const at = now.getTime();
  const iso = (d: Date | null) => (d ? d.toISOString() : null);
  switch (account.status) {
    case 'TRIALING': {
      const left = Math.ceil((account.trialEndsAt.getTime() - at) / DAY);
      return at < account.trialEndsAt.getTime()
        ? { active: true, status: 'TRIALING', reason: 'trial', accessUntil: iso(account.trialEndsAt), trialDaysLeft: Math.max(left, 0) }
        : { active: false, status: 'TRIALING', reason: 'trial_ended', accessUntil: iso(account.trialEndsAt), trialDaysLeft: 0 };
    }
    case 'ACTIVE': {
      // Safety net if renewal webhooks never arrive: allow one grace window
      // past the paid period, then stop.
      const hardStop = account.currentPeriodEnd ? account.currentPeriodEnd.getTime() + PLAN.graceDays * DAY : null;
      if (hardStop !== null && at > hardStop) {
        return { active: false, status: 'ACTIVE', reason: 'payment_failed', accessUntil: iso(account.currentPeriodEnd), trialDaysLeft: null };
      }
      return { active: true, status: 'ACTIVE', reason: 'subscribed', accessUntil: null, trialDaysLeft: null };
    }
    case 'PAST_DUE':
      return account.graceUntil && at < account.graceUntil.getTime()
        ? { active: true, status: 'PAST_DUE', reason: 'grace', accessUntil: iso(account.graceUntil), trialDaysLeft: null }
        : { active: false, status: 'PAST_DUE', reason: 'payment_failed', accessUntil: iso(account.graceUntil), trialDaysLeft: null };
    case 'CANCELLED':
      return account.currentPeriodEnd && at < account.currentPeriodEnd.getTime()
        ? { active: true, status: 'CANCELLED', reason: 'cancelled_until_period_end', accessUntil: iso(account.currentPeriodEnd), trialDaysLeft: null }
        : { active: false, status: 'CANCELLED', reason: 'subscription_ended', accessUntil: iso(account.currentPeriodEnd), trialDaysLeft: null };
    case 'EXPIRED':
    default:
      return { active: false, status: 'EXPIRED', reason: 'subscription_ended', accessUntil: null, trialDaysLeft: null };
  }
}
