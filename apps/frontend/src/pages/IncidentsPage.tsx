import { FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api';

type Incident = {
  id: string;
  title: string;
  severity: string;
  status: string;
  createdAt?: string;
};

export default function IncidentsPage() {
  const [items, setItems] = useState<Incident[]>([]);
  const [title, setTitle] = useState('API latency spike');
  const [severity, setSeverity] = useState('SEV2');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      setError('');
      const res = await api.get('/incidents');
      const list = Array.isArray(res.data) ? res.data : res.data?.items ?? [];
      setItems(list);
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Failed to load incidents');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const createIncident = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post(
        '/incidents',
        {
          title,
          description: 'Created from frontend',
          severity
        },
        {
          headers: {
            'x-idempotency-key': crypto.randomUUID()
          }
        }
      );
      setTitle('');
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Create failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-bold">Incidents</h1>

      <form onSubmit={createIncident} className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <h2 className="mb-3 font-semibold">Create incident</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <input
            className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2"
            placeholder="Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
          <select
            className="rounded-md border border-slate-700 bg-slate-950 px-3 py-2"
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
          >
            <option>SEV1</option>
            <option>SEV2</option>
            <option>SEV3</option>
            <option>SEV4</option>
          </select>
          <button
            disabled={busy}
            className="rounded-md bg-blue-600 px-4 py-2 font-medium hover:bg-blue-500 disabled:opacity-60"
          >
            {busy ? 'Creating...' : 'Create'}
          </button>
        </div>
      </form>

      {error ? <div className="rounded-md bg-red-950 p-3 text-red-200">{error}</div> : null}

      <div className="overflow-hidden rounded-xl border border-slate-800">
        <table className="min-w-full divide-y divide-slate-800">
          <thead className="bg-slate-900">
            <tr>
              <th className="px-4 py-2 text-left text-xs text-slate-400">ID</th>
              <th className="px-4 py-2 text-left text-xs text-slate-400">Title</th>
              <th className="px-4 py-2 text-left text-xs text-slate-400">Severity</th>
              <th className="px-4 py-2 text-left text-xs text-slate-400">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800 bg-slate-950">
            {items.map((it) => (
              <tr key={it.id}>
                <td className="px-4 py-2 text-xs text-slate-400">{it.id}</td>
                <td className="px-4 py-2">{it.title}</td>
                <td className="px-4 py-2">{it.severity}</td>
                <td className="px-4 py-2">{it.status}</td>
              </tr>
            ))}
            {items.length === 0 ? (
              <tr>
                <td className="px-4 py-3 text-slate-500" colSpan={4}>
                  No incidents yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}