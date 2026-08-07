import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import StatCard from '../components/StatCard';

type Overview = {
  organizationId: string;
  totals: {
    total: number;
    open: number;
    resolved: number;
    breachedSla: number;
  };
  averages: {
    mttaMinutes: number | null;
    mttrMinutes: number | null;
  };
};

export default function DashboardPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const run = async () => {
      try {
        const res = await api.get('/analytics/overview', {
          params: { organizationId: 'org_acme' }
        });
        setData(res.data);
      } catch (e: any) {
        setError(e?.response?.data?.message || 'Failed to load analytics overview');
      }
    };
    run();
  }, []);

  if (error) {
    return <div className="rounded-md bg-red-950 p-3 text-red-200">{error}</div>;
  }

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold">Reliability Dashboard</h1>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3 lg:grid-cols-5">
        <StatCard label="Total Incidents" value={data?.totals.total ?? '-'} />
        <StatCard label="Open" value={data?.totals.open ?? '-'} />
        <StatCard label="Resolved" value={data?.totals.resolved ?? '-'} />
        <StatCard label="SLA Breaches" value={data?.totals.breachedSla ?? '-'} />
        <StatCard
          label="Avg MTTR (min)"
          value={data?.averages.mttrMinutes ?? '-'}
          hint={`MTTA: ${data?.averages.mttaMinutes ?? '-'} min`}
        />
      </div>
    </section>
  );
}