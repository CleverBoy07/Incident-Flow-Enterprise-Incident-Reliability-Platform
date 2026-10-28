import { useCallback, useEffect, useState } from 'react';
import Topbar from '../../components/layout/Topbar';
import Pagination from '../../components/ui/Pagination';
import EmptyState from '../../components/ui/EmptyState';
import Spinner from '../../components/ui/Spinner';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import type { AuditEntry } from '../../types';

export default function AuditLogPage() {
  const { user } = useAuth();
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [limit] = useState(50);
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/audit', {
        params: {
          page,
          limit,
          action: action || undefined,
          entityType: entityType || undefined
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
      setError(errorMessage(e, 'Failed to load audit log'));
    } finally {
      setLoading(false);
    }
  }, [user, page, limit, action, entityType]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <Topbar title="Audit log" subtitle="Every recorded action across your organization" />
      <div className="page">
        <div className="toolbar-row" style={{ marginBottom: 16 }}>
          <input
            className="input"
            style={{ maxWidth: 220 }}
            placeholder="Filter by action…"
            value={action}
            onChange={(e) => {
              setPage(1);
              setAction(e.target.value);
            }}
          />
          <input
            className="input"
            style={{ maxWidth: 220 }}
            placeholder="Filter by entity type…"
            value={entityType}
            onChange={(e) => {
              setPage(1);
              setEntityType(e.target.value);
            }}
          />
        </div>

        {error ? <div className="error-banner">{error}</div> : null}

        <div className="table-wrap">
          {loading ? (
            <div style={{ padding: 32, display: 'grid', placeItems: 'center' }}>
              <Spinner />
            </div>
          ) : items.length === 0 ? (
            <EmptyState title="No audit entries match these filters" />
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Actor</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {items.map((entry) => (
                  <tr key={entry.id}>
                    <td style={{ fontWeight: 600 }}>{entry.action}</td>
                    <td style={{ color: 'var(--text-faint)' }}>
                      {entry.entityType ?? '—'}
                      {entry.entityId ? ` · ${entry.entityId}` : ''}
                    </td>
                    <td style={{ color: 'var(--text-faint)' }}>{entry.actorUserId ?? 'system'}</td>
                    <td style={{ color: 'var(--text-faint)' }}>{new Date(entry.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {!loading && items.length > 0 ? <Pagination page={page} limit={limit} total={total} onPage={setPage} /> : null}
        </div>
      </div>
    </>
  );
}
