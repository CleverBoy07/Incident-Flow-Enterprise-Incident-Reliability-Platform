import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCircle2, CreditCard, ExternalLink, RefreshCw } from 'lucide-react';
import Topbar from '../../components/layout/Topbar';
import Spinner from '../../components/ui/Spinner';
import { billingApi, errorMessage, formatMoney } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import type { BillingSummary, PriceOption } from '../../types';

const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

const STATUS_COPY: Record<string, { label: string; tone: 'good' | 'warn' | 'bad' }> = {
  trial: { label: 'Free trial', tone: 'good' },
  subscribed: { label: 'Active — renews automatically', tone: 'good' },
  grace: { label: 'Payment failed — retrying', tone: 'warn' },
  cancelled_until_period_end: { label: 'Cancelled — active until period end', tone: 'warn' },
  trial_ended: { label: 'Trial ended', tone: 'bad' },
  payment_failed: { label: 'Payment required', tone: 'bad' },
  subscription_ended: { label: 'Subscription ended', tone: 'bad' }
};

export default function BillingPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const isOwner = user?.role === 'OWNER';
  const checkoutResult = params.get('checkout');

  const load = useCallback(async () => {
    try {
      setSummary(await billingApi.summary());
      setError('');
    } catch (e) {
      setError(errorMessage(e, 'Could not load billing'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // After returning from the provider, the webhook may arrive a few seconds
  // later: poll briefly instead of showing a stale "trial" state.
  useEffect(() => {
    if (checkoutResult !== 'success' || summary?.account.hasSubscription) return;
    const timer = setInterval(() => void load(), 3000);
    const stop = setTimeout(() => clearInterval(timer), 60000);
    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [checkoutResult, summary?.account.hasSubscription, load]);

  const subscribe = async (option: PriceOption) => {
    setBusy(option.provider);
    setError('');
    try {
      const { url } = await billingApi.checkout(option.provider);
      // Hosted, provider-owned page: card/UPI details never touch IncidentFlow.
      window.location.assign(url);
    } catch (e) {
      setError(errorMessage(e, 'Could not start checkout'));
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (!window.confirm('Cancel autopay? You keep full access until the end of the current billing period, and you will not be charged again.')) return;
    setBusy('cancel');
    try {
      await billingApi.cancel();
      await load();
    } catch (e) {
      setError(errorMessage(e, 'Could not cancel'));
    } finally {
      setBusy(null);
    }
  };

  const manage = async () => {
    setBusy('manage');
    try {
      const { url } = await billingApi.manage();
      if (url) window.location.assign(url);
      else setError('Razorpay sends links to update your payment method by email/SMS. Contact support if you need help.');
    } catch (e) {
      setError(errorMessage(e, 'Could not open payment management'));
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <>
        <Topbar title="Billing" />
        <div className="page">
          <Spinner />
        </div>
      </>
    );
  }

  const ent = summary?.entitlement;
  const status = ent ? STATUS_COPY[ent.reason] : undefined;
  const account = summary?.account;
  const canSubscribe = isOwner && account && !account.hasSubscription;

  return (
    <>
      <Topbar title="Billing" subtitle="Plan, autopay, and payment history for your organization" />
      <div className="page">
        {checkoutResult === 'success' ? (
          <div className="info-banner" role="status">
            {account?.hasSubscription ? 'Payment confirmed — thank you! Autopay is set up.' : 'Payment received by the provider. Confirming your subscription…'}
            <button className="link-btn" onClick={() => setParams({})}>
              Dismiss
            </button>
          </div>
        ) : null}
        {checkoutResult === 'cancelled' ? (
          <div className="info-banner" role="status">
            Checkout was cancelled. You have not been charged.
            <button className="link-btn" onClick={() => setParams({})}>
              Dismiss
            </button>
          </div>
        ) : null}
        {error ? (
          <div className="error-banner" role="alert">
            {error}
          </div>
        ) : null}

        {summary && ent && account ? (
          <>
            <section className="card card-pad billing-status" aria-label="Current plan">
              <div>
                <div className="metric-label">Current plan</div>
                <div className="billing-plan-name">{account.status === 'TRIALING' ? `${summary.plan.name} — free trial` : summary.plan.name}</div>
                <span className={`status-pill tone-${status?.tone ?? 'warn'}`}>{status?.label ?? ent.status}</span>
              </div>
              <dl className="kv-grid billing-kv">
                {account.status === 'TRIALING' ? (
                  <>
                    <dt>Trial ends</dt>
                    <dd>
                      {fmtDate(account.trialEndsAt)}
                      {ent.trialDaysLeft !== null && ent.active ? ` (${ent.trialDaysLeft} day${ent.trialDaysLeft === 1 ? '' : 's'} left)` : ''}
                    </dd>
                  </>
                ) : (
                  <>
                    <dt>Paid with</dt>
                    <dd>{account.provider === 'RAZORPAY' ? 'Razorpay (INR)' : account.provider === 'STRIPE' ? 'Stripe (USD)' : '—'}</dd>
                    <dt>{account.cancelAtPeriodEnd || account.status === 'CANCELLED' ? 'Access until' : 'Next renewal'}</dt>
                    <dd>{fmtDate(account.currentPeriodEnd)}</dd>
                  </>
                )}
                {account.status === 'PAST_DUE' ? (
                  <>
                    <dt>Retrying until</dt>
                    <dd>{fmtDate(account.graceUntil)}</dd>
                  </>
                ) : null}
              </dl>
              {isOwner && account.hasSubscription ? (
                <div className="billing-actions">
                  <button className="btn btn-secondary btn-sm" onClick={manage} disabled={busy !== null}>
                    <CreditCard size={15} /> Manage payment method
                  </button>
                  {!account.cancelAtPeriodEnd ? (
                    <button className="btn btn-ghost btn-sm" onClick={cancel} disabled={busy !== null}>
                      Cancel autopay
                    </button>
                  ) : null}
                </div>
              ) : null}
              <button className="icon-btn" onClick={() => void load()} aria-label="Refresh billing status" title="Refresh">
                <RefreshCw size={16} />
              </button>
            </section>

            {!ent.active ? (
              <div className="error-banner" role="alert">
                New incidents, uploads, and AI investigations are paused until the subscription is active. Your existing incidents, timelines, and files remain
                fully readable.
              </div>
            ) : null}

            {account.hasSubscription ? null : (
              <section aria-label="Subscribe" style={{ marginTop: 18 }}>
                <h2 className="section-title">Subscribe to {summary.plan.name}</h2>
                <p className="metric-hint" style={{ marginBottom: 14 }}>
                  One plan, everything included. Billed monthly with autopay — cancel anytime and keep access until the end of the paid period.
                </p>
                <div className="price-grid">
                  {summary.plan.priceOptions.map((option) => (
                    <article className="price-card" key={option.provider}>
                      <div className="price-amount">
                        {formatMoney(option.amountMinor, option.currency)}
                        <span>/month</span>
                      </div>
                      <div className="metric-hint">
                        {option.currency === 'INR' ? 'Pay in INR via Razorpay' : 'Pay in USD via Stripe'}
                        <br />
                        {option.methods}
                      </div>
                      <ul className="feature-list">
                        {summary.plan.features.map((f) => (
                          <li key={f}>
                            <CheckCircle2 size={15} aria-hidden="true" /> {f}
                          </li>
                        ))}
                      </ul>
                      {canSubscribe ? (
                        <button className="btn btn-primary" disabled={!option.available || busy !== null} onClick={() => subscribe(option)}>
                          {busy === option.provider ? 'Redirecting…' : option.available ? 'Subscribe with autopay' : 'Not available yet'}
                        </button>
                      ) : (
                        <p className="field-hint">Only the organization owner can subscribe.</p>
                      )}
                    </article>
                  ))}
                </div>
                <p className="field-hint" style={{ marginTop: 10 }}>
                  You are redirected to Razorpay or Stripe to authorize recurring payments. IncidentFlow never sees or stores your card or UPI details. Prices
                  exclude applicable taxes.
                </p>
              </section>
            )}

            <section className="card card-pad" style={{ marginTop: 18 }} aria-label="Payment history">
              <h2 className="section-title" style={{ fontSize: 14 }}>
                Payment history
              </h2>
              {summary.payments.length === 0 ? (
                <p className="metric-hint">No payments yet.</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Amount</th>
                        <th>Status</th>
                        <th>Invoice</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summary.payments.map((p) => (
                        <tr key={p.id}>
                          <td>{fmtDate(p.paidAt)}</td>
                          <td>{formatMoney(p.amountMinor, p.currency)}</td>
                          <td>
                            <span className={`status-pill tone-${p.status === 'SUCCEEDED' ? 'good' : 'bad'}`}>{p.status === 'SUCCEEDED' ? 'Paid' : 'Failed'}</span>
                          </td>
                          <td>
                            {p.invoiceUrl ? (
                              <a href={p.invoiceUrl} target="_blank" rel="noopener noreferrer" className="row-link">
                                View <ExternalLink size={12} />
                              </a>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        ) : null}
      </div>
    </>
  );
}
