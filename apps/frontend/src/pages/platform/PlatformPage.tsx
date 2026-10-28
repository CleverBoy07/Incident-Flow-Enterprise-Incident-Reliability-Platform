import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import Topbar from '../../components/layout/Topbar';
import Spinner from '../../components/ui/Spinner';
import EmptyState from '../../components/ui/EmptyState';
import { api, errorMessage, formatMoney } from '../../lib/api';

type Org = {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  suspendedAt: string | null;
  suspendedReason: string | null;
  activeUsers: number;
  owner: { email: string; fullName: string } | null;
};
type Account = {
  organizationId: string;
  status: string;
  provider: string | null;
  currency: string | null;
  trialEndsAt: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  entitlement: { active: boolean; reason: string; trialDaysLeft: number | null };
};
type Metrics = {
  accountsByStatus: Record<string, number>;
  estimatedMrrMinor: Record<string, number>;
  collectedLast30DaysMinor: Record<string, number>;
  paymentsLast30Days: number;
  failedPaymentsLast30Days: number;
  trialsEndingIn7Days: number;
};
type Stats = { organizations: number; suspended: number; users: number; newOrganizations30d: number };
type Payment = { id: string; organizationId: string; provider: string; amountMinor: number; currency: string; status: string; paidAt: string };
type Hook = { id: string; provider: string; type: string; outcome: string; organizationId: string | null; detail: string | null; receivedAt: string };

const TABS = ['Overview', 'Customers', 'Payments', 'Webhooks'] as const;
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : '—');

/** Console for the company operating IncidentFlow (platform operators only). */
export default function PlatformPage() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Overview');
  const [stats, setStats] = useState<Stats | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (query = '') => {
    setLoading(true);
    setError('');
    try {
      const [s, m, o, a, p, h] = await Promise.all([
        api.get<Stats>('/auth/platform/stats'),
        api.get<Metrics>('/billing/platform/metrics'),
        api.get<{ items: Org[] }>('/auth/platform/organizations', { params: { search: query || undefined, limit: 200 } }),
        api.get<Account[]>('/billing/platform/accounts', { params: { limit: 500 } }),
        api.get<Payment[]>('/billing/platform/payments', { params: { limit: 100 } }),
        api.get<Hook[]>('/billing/platform/webhooks', { params: { limit: 100 } })
      ]);
      setStats(s.data);
      setMetrics(m.data);
      setOrgs(o.data.items);
      setAccounts(a.data);
      setPayments(p.data);
      setHooks(h.data);
    } catch (e) {
      setError(errorMessage(e, 'Could not load platform data'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const accountByOrg = useMemo(() => new Map(accounts.map((a) => [a.organizationId, a])), [accounts]);
  const orgName = useMemo(() => new Map(orgs.map((o) => [o.id, o.name])), [orgs]);

  const toggleSuspension = async (org: Org) => {
    const suspend = !org.suspendedAt;
    const reason = suspend ? window.prompt(`Suspend ${org.name}? All members are signed out and cannot sign in.\nReason (shown to operators only):`) : null;
    if (suspend && reason === null) return;
    if (!suspend && !window.confirm(`Reinstate ${org.name}?`)) return;
    setBusy(org.id);
    try {
      await api.patch(`/auth/platform/organizations/${org.id}/suspension`, { suspended: suspend, ...(reason ? { reason } : {}) });
      await load(search);
    } catch (e) {
      setError(errorMessage(e, 'Could not change suspension'));
    } finally {
      setBusy(null);
    }
  };

  const extendTrial = async (org: Org) => {
    const days = Number(window.prompt(`Extend ${org.name}'s trial by how many days? (1–90)`, '14'));
    if (!Number.isInteger(days) || days < 1) return;
    setBusy(org.id);
    try {
      await api.post(`/billing/platform/accounts/${org.id}/extend-trial`, { days });
      await load(search);
    } catch (e) {
      setError(errorMessage(e, 'Could not extend trial'));
    } finally {
      setBusy(null);
    }
  };

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    void load(search);
  };

  return (
    <>
      <Topbar title="Platform" subtitle="IncidentFlow operations — all customers, billing, and revenue" />
      <div className="page">
        <div className="tabs" role="tablist" style={{ marginBottom: 16 }}>
          {TABS.map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </div>
        {error ? (
          <div className="error-banner" role="alert">
            {error}
          </div>
        ) : null}
        {loading ? <Spinner /> : null}

        {!loading && tab === 'Overview' && stats && metrics ? (
          <div className="metric-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            <Metric label="Customer organizations" value={stats.organizations} hint={`${stats.newOrganizations30d} new in 30 days`} />
            <Metric label="Active users" value={stats.users} />
            <Metric label="Paying (active)" value={metrics.accountsByStatus.ACTIVE ?? 0} hint={`${metrics.accountsByStatus.PAST_DUE ?? 0} past due`} />
            <Metric label="On trial" value={metrics.accountsByStatus.TRIALING ?? 0} hint={`${metrics.trialsEndingIn7Days} ending within 7 days`} />
            <Metric
              label="Estimated MRR"
              value={Object.entries(metrics.estimatedMrrMinor)
                .filter(([, v]) => v > 0)
                .map(([c, v]) => formatMoney(v, c))
                .join(' + ') || '—'}
              hint="Active subscriptions × list price"
            />
            <Metric
              label="Collected (30 days)"
              value={Object.entries(metrics.collectedLast30DaysMinor)
                .map(([c, v]) => formatMoney(v, c))
                .join(' + ') || '—'}
              hint={`${metrics.paymentsLast30Days} payments, ${metrics.failedPaymentsLast30Days} failed`}
            />
            <Metric label="Suspended" value={stats.suspended} />
            <Metric label="Churned / expired" value={(metrics.accountsByStatus.EXPIRED ?? 0) + (metrics.accountsByStatus.CANCELLED ?? 0)} />
          </div>
        ) : null}

        {!loading && tab === 'Customers' ? (
          <>
            <form onSubmit={onSearch} className="toolbar-row" style={{ marginBottom: 12 }}>
              <input className="input" style={{ maxWidth: 300 }} aria-label="Search organizations" placeholder="Search name or slug…" value={search} onChange={(e) => setSearch(e.target.value)} />
              <button className="btn btn-secondary btn-sm">Search</button>
            </form>
            {orgs.length === 0 ? (
              <EmptyState title="No organizations found" />
            ) : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Organization</th>
                      <th>Owner</th>
                      <th>Users</th>
                      <th>Billing</th>
                      <th>Joined</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {orgs.map((o) => {
                      const acct = accountByOrg.get(o.id);
                      return (
                        <tr key={o.id}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{o.name}</div>
                            <div className="metric-hint">{o.slug}</div>
                            {o.suspendedAt ? <span className="status-pill tone-bad">Suspended</span> : null}
                          </td>
                          <td>{o.owner ? <span title={o.owner.fullName}>{o.owner.email}</span> : '—'}</td>
                          <td>{o.activeUsers}</td>
                          <td>
                            {acct ? (
                              <>
                                <span className={`status-pill tone-${acct.entitlement.active ? 'good' : 'bad'}`}>{acct.status}</span>
                                <div className="metric-hint">
                                  {acct.status === 'TRIALING'
                                    ? `trial ends ${fmt(acct.trialEndsAt)}`
                                    : `${acct.provider ?? ''} ${acct.currency ?? ''} · ${acct.cancelAtPeriodEnd ? 'ends' : 'renews'} ${fmt(acct.currentPeriodEnd)}`}
                                </div>
                              </>
                            ) : (
                              <span className="metric-hint">not started</span>
                            )}
                          </td>
                          <td>{fmt(o.createdAt)}</td>
                          <td>
                            <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                              {!acct || acct.status === 'TRIALING' || !acct.entitlement.active ? (
                                <button className="btn btn-secondary btn-sm" disabled={busy === o.id} onClick={() => extendTrial(o)}>
                                  Extend trial
                                </button>
                              ) : null}
                              <button className={`btn btn-sm ${o.suspendedAt ? 'btn-secondary' : 'btn-danger'}`} disabled={busy === o.id} onClick={() => toggleSuspension(o)}>
                                {o.suspendedAt ? 'Reinstate' : 'Suspend'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : null}

        {!loading && tab === 'Payments' ? (
          payments.length === 0 ? (
            <EmptyState title="No payments yet" hint="Payments appear here as Razorpay and Stripe report them by webhook." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Organization</th>
                    <th>Provider</th>
                    <th>Amount</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td>{new Date(p.paidAt).toLocaleString()}</td>
                      <td>{orgName.get(p.organizationId) ?? p.organizationId}</td>
                      <td>{p.provider}</td>
                      <td>{formatMoney(p.amountMinor, p.currency)}</td>
                      <td>
                        <span className={`status-pill tone-${p.status === 'SUCCEEDED' ? 'good' : 'bad'}`}>{p.status}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}

        {!loading && tab === 'Webhooks' ? (
          hooks.length === 0 ? (
            <EmptyState title="No webhook deliveries yet" hint="Signed events from Razorpay and Stripe are recorded here, including duplicates and ignored events." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Received</th>
                    <th>Provider</th>
                    <th>Event</th>
                    <th>Organization</th>
                    <th>Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {hooks.map((h) => (
                    <tr key={h.id}>
                      <td>{new Date(h.receivedAt).toLocaleString()}</td>
                      <td>{h.provider}</td>
                      <td>
                        <code>{h.type}</code>
                      </td>
                      <td>{h.organizationId ? orgName.get(h.organizationId) ?? h.organizationId : '—'}</td>
                      <td title={h.detail ?? ''}>
                        <span className={`status-pill tone-${h.outcome === 'PROCESSED' ? 'good' : 'warn'}`}>{h.outcome}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : null}
      </div>
    </>
  );
}

function Metric({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="metric-card">
      <div className="metric-label">{label}</div>
      <div className="metric-value">{value}</div>
      {hint ? <div className="metric-hint">{hint}</div> : null}
    </div>
  );
}
