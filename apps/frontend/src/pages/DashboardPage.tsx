import { useEffect, useState } from 'react';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth';
import Topbar from '../components/layout/Topbar';
import Spinner from '../components/ui/Spinner';
import type { AnalyticsDailyPoint, AnalyticsOverview } from '../types';

export default function DashboardPage() {
  const { user } = useAuth();
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null);
  const [daily, setDaily] = useState<AnalyticsDailyPoint[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) return;
    const run = async () => {
      setLoading(true);
      try {
        const [ov, dl] = await Promise.all([
          api.get('/analytics/overview'),
          api.get('/analytics/daily', { params: { days: 14 } })
        ]);
        setOverview(ov.data);
        setDaily(Array.isArray(dl.data) ? dl.data : dl.data?.items ?? []);
      } catch (e) {
        setError(errorMessage(e, 'Failed to load analytics'));
      } finally {
        setLoading(false);
      }
    };
    run();
  }, [user]);

  const metrics = [
    { label: 'Total incidents', value: overview?.totals.total ?? '—' },
    { label: 'Open now', value: overview?.totals.open ?? '—' },
    { label: 'Resolved', value: overview?.totals.resolved ?? '—' },
    { label: 'SLA breaches', value: overview?.totals.breachedSla ?? '—' }
  ];

  return (
    <>
      <Topbar title="Dashboard" subtitle={`Signed in as ${user?.email}`} />
      <div className="page">
        {error ? <div className="error-banner">{error}</div> : null}

        {loading ? (
          <Spinner />
        ) : (
          <>
            <div className="metric-grid">
              {metrics.map((m) => (
                <div className="metric-card" key={m.label}>
                  <div className="metric-label">{m.label}</div>
                  <div className="metric-value">{m.value}</div>
                </div>
              ))}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12, marginTop: 12 }}>
              <div className="card card-pad">
                <div className="section-title" style={{ fontSize: 15, marginBottom: 4 }}>
                  Incident volume, last 14 days
                </div>
                <div className="section-sub" style={{ marginBottom: 16 }}>
                  Opened vs. resolved
                </div>
                {daily.length === 0 ? (
                  <p className="metric-hint">No data yet — create an incident to see trends here.</p>
                ) : (
                  <ResponsiveContainer width="100%" height={240}>
                    <AreaChart data={daily}>
                      <defs>
                        <linearGradient id="openedGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#ef5b48" stopOpacity={0.35} />
                          <stop offset="100%" stopColor="#ef5b48" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="resolvedGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#34c98b" stopOpacity={0.35} />
                          <stop offset="100%" stopColor="#34c98b" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="#263a54" strokeDasharray="3 3" vertical={false} />
                      <XAxis dataKey="date" stroke="#5c6d88" fontSize={11} tickLine={false} />
                      <YAxis stroke="#5c6d88" fontSize={11} tickLine={false} axisLine={false} allowDecimals={false} />
                      <Tooltip
                        contentStyle={{ background: '#172236', border: '1px solid #263a54', fontSize: 12.5 }}
                      />
                      <Area type="monotone" dataKey="opened" stroke="#ef5b48" fill="url(#openedGrad)" strokeWidth={2} />
                      <Area
                        type="monotone"
                        dataKey="resolved"
                        stroke="#34c98b"
                        fill="url(#resolvedGrad)"
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>

              <div className="card card-pad">
                <div className="section-title" style={{ fontSize: 15, marginBottom: 14 }}>
                  Response time
                </div>
                <dl className="kv-grid">
                  <dt>Avg. MTTA</dt>
                  <dd>{overview?.averages.mttaMinutes != null ? `${overview.averages.mttaMinutes}m` : '—'}</dd>
                  <dt>Avg. MTTR</dt>
                  <dd>{overview?.averages.mttrMinutes != null ? `${overview.averages.mttrMinutes}m` : '—'}</dd>
                </dl>
                  <a href="/app/incidents" className="btn btn-secondary" style={{ marginTop: 18, width: '100%' }}>
                  View incidents
                </a>
              </div>
            </div>
          </>
        )}
      </div>
    </>
  );
}
