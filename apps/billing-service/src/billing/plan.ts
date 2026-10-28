/**
 * The commercial model: a free trial, then one paid plan billed monthly with
 * autopay. Prices are display values; the amount actually charged is defined
 * by the plan/price object configured in Razorpay (RAZORPAY_PLAN_ID) and
 * Stripe (STRIPE_PRICE_ID). Keep them in sync when changing prices.
 */
export const PLAN = {
  id: 'pro',
  name: process.env.BILLING_PLAN_NAME ?? 'IncidentFlow Pro',
  interval: 'month' as const,
  trialDays: positiveInt(process.env.BILLING_TRIAL_DAYS, 14),
  /** Days a PAST_DUE account keeps access while the provider retries the charge. */
  graceDays: positiveInt(process.env.BILLING_GRACE_DAYS, 7),
  prices: {
    INR: positiveInt(process.env.BILLING_PRICE_INR_MINOR, 249900), // ₹2,499.00
    USD: positiveInt(process.env.BILLING_PRICE_USD_MINOR, 2900), // $29.00
  },
  features: [
    'Unlimited incidents, services, and responders',
    'Real-time timelines and collaboration',
    'AI investigation with your runbooks',
    'Analytics, audit trail, and file attachments',
  ],
};

export type Currency = keyof typeof PLAN.prices;

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}
