import { useCallback, useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import Topbar from '../../components/layout/Topbar';
import SeverityBadge from '../../components/ui/SeverityBadge';
import StatusBadge from '../../components/ui/StatusBadge';
import EmptyState from '../../components/ui/EmptyState';
import Pagination from '../../components/ui/Pagination';
import Spinner from '../../components/ui/Spinner';
import CreateIncidentModal from './CreateIncidentModal';
import { api, errorMessage } from '../../lib/api';
import { getStoredToken, refreshAccessToken } from '../../lib/api';
import { createIncidentRealtimeClient } from '../../lib/realtime-client';
import type { Incident, IncidentSeverity, IncidentStatus } from '../../types';

const STATUSES: IncidentStatus[] = ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'MITIGATED', 'RESOLVED', 'CLOSED'];
const SEVERITIES: IncidentSeverity[] = ['SEV1', 'SEV2', 'SEV3', 'SEV4'];

export default function IncidentsListPage() {
  const [items, setItems] = useState<Incident[]>([]);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [status, setStatus] = useState<IncidentStatus | ''>('');
  const [severity, setSeverity] = useState<IncidentSeverity | ''>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/incidents', {
        params: {
          page,
          limit,
          status: status || undefined,
          severity: severity || undefined,
          search: search || undefined
        }
      });
      const data = res.data;
      if (Array.isArray(data)) {
        setItems(data);
        setTotal(undefined);
      } else {
        setItems(data?.items ?? []);
        setTotal(data?.pagination?.total ?? data?.total);
      }
    } catch (e) {
      setError(errorMessage(e, 'Failed to load incidents'));
    } finally {
      setLoading(false);
    }
  }, [page, limit, status, severity, search]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const realtime = createIncidentRealtimeClient({
      getToken: getStoredToken,
      refreshToken: refreshAccessToken,
      onEvent: () => { load(); },
    });
    return () => realtime.disconnect();
  }, [load]);

  return (
    <>
      <Topbar title="Incidents" subtitle="Every incident, live and historical" />
      <div className="page">
        <div className="toolbar-row" style={{ marginBottom: 16 }}>
          <div style={{ position: 'relative', minWidth: 220 }}>
            <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-faint)' }} />
            <input
              className="input"
              style={{ paddingLeft: 32 }}
              placeholder="Search title…"
              value={search}
              onChange={(e) => {
                setPage(1);
                setSearch(e.target.value);
              }}
            />
          </div>
          <select
            className="select"
            style={{ width: 170 }}
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value as IncidentStatus | '');
            }}
          >
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            className="select"
            style={{ width: 150 }}
            value={severity}
            onChange={(e) => {
              setPage(1);
              setSeverity(e.target.value as IncidentSeverity | '');
            }}
          >
            <option value="">All severities</option>
            {SEVERITIES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <div className="spacer" />
          <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
            <Plus size={15} /> Declare incident
          </button>
        </div>

        {error ? <div className="error-banner">{error}</div> : null}

        <div className="table-wrap">
          {loading ? (
            <div style={{ padding: 32, display: 'grid', placeItems: 'center' }}>
              <Spinner />
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              title="No incidents match these filters"
              hint="Declare a new incident or widen your filters."
            />
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Severity</th>
                  <th>Status</th>
                  <th>Service</th>
                  <th>Started</th>
                </tr>
              </thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.id}>
                    <td>
                      <Link className="row-link" to={`/app/incidents/${it.id}`} style={{ fontWeight: 600 }}>
                        {it.title}
                      </Link>
                    </td>
                    <td>
                      <SeverityBadge severity={it.severity} />
                    </td>
                    <td>
                      <StatusBadge status={it.status} />
                    </td>
                    <td style={{ color: 'var(--text-faint)' }}>{it.service?.name ?? '—'}</td>
                    <td style={{ color: 'var(--text-faint)' }}>{new Date(it.startedAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!loading && items.length > 0 ? <Pagination page={page} limit={limit} total={total} onPage={setPage} /> : null}
        </div>
      </div>

      {showCreate ? (
        <CreateIncidentModal
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            setPage(1);
            load();
          }}
        />
      ) : null}
    </>
  );
}
