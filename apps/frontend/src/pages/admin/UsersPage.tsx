import { FormEvent, useCallback, useEffect, useState } from 'react';
import { UserPlus } from 'lucide-react';
import Modal from '../../components/ui/Modal';
import Topbar from '../../components/layout/Topbar';
import EmptyState from '../../components/ui/EmptyState';
import Spinner from '../../components/ui/Spinner';
import Pagination from '../../components/ui/Pagination';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import type { AdminUser, Role } from '../../types';

const ROLES: Role[] = ['OWNER', 'ADMIN', 'RESPONDER', 'VIEWER'];

export default function UsersPage() {
  const { user: me } = useAuth();
  const [items, setItems] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState<number | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [limit] = useState(20);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ fullName: '', email: '', role: 'RESPONDER' as Role, initialPassword: '' });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const assignableRoles = me?.role === 'OWNER' ? ROLES : ROLES.filter((r) => r !== 'OWNER');

  const createUser = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      await api.post('/auth/users', draft);
      setAdding(false);
      setDraft({ fullName: '', email: '', role: 'RESPONDER', initialPassword: '' });
      await load();
    } catch (err) {
      setFormError(errorMessage(err, 'Could not add user'));
    } finally {
      setSaving(false);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/auth/users', { params: { page, limit, search: search || undefined } });
      const data = res.data;
      setItems(Array.isArray(data) ? data : data?.items ?? []);
      setTotal(data?.total);
    } catch (e) {
      setError(errorMessage(e, 'Failed to load users'));
    } finally {
      setLoading(false);
    }
  }, [page, limit, search]);

  useEffect(() => {
    load();
  }, [load]);

  const changeRole = async (userId: string, role: Role) => {
    setRowBusy(userId);
    setError('');
    try {
      const res = await api.patch(`/auth/users/${userId}/role`, { role });
      setItems((prev) => prev.map((u) => (u.id === userId ? { ...u, role: res.data.role } : u)));
    } catch (e) {
      setError(errorMessage(e, 'Could not change role'));
    } finally {
      setRowBusy(null);
    }
  };

  const toggleActive = async (userId: string, isActive: boolean) => {
    setRowBusy(userId);
    setError('');
    try {
      const res = await api.patch(`/auth/users/${userId}/status`, { isActive });
      setItems((prev) => prev.map((u) => (u.id === userId ? { ...u, isActive: res.data.isActive } : u)));
    } catch (e) {
      setError(errorMessage(e, 'Could not update status'));
    } finally {
      setRowBusy(null);
    }
  };

  return (
    <>
      <Topbar
        title="Users"
        subtitle="Everyone in your organization"
        actions={
          <button className="btn btn-primary btn-sm" onClick={() => setAdding(true)}>
            <UserPlus size={15} /> Add user
          </button>
        }
      />
      {adding ? (
        <Modal title="Add a teammate" onClose={() => setAdding(false)}>
          <form onSubmit={createUser}>
            <div>
              {formError ? (
                <div className="error-banner" role="alert">
                  {formError}
                </div>
              ) : null}
              <div className="field">
                <label className="field-label" htmlFor="nu-name">Full name</label>
                <input id="nu-name" className="input" value={draft.fullName} maxLength={120} required onChange={(e) => setDraft({ ...draft, fullName: e.target.value })} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="nu-email">Email</label>
                <input id="nu-email" className="input" type="email" value={draft.email} required onChange={(e) => setDraft({ ...draft, email: e.target.value })} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="nu-role">Role</label>
                <select id="nu-role" className="select" value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as Role })}>
                  {assignableRoles.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="nu-pass">Initial password</label>
                <input id="nu-pass" className="input" type="password" autoComplete="new-password" minLength={10} maxLength={128} required value={draft.initialPassword} onChange={(e) => setDraft({ ...draft, initialPassword: e.target.value })} aria-describedby="nu-pass-hint" />
                <p id="nu-pass-hint" className="field-hint">Share it with them securely. At least 10 characters with upper/lowercase and a number.</p>
              </div>
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setAdding(false)}>Cancel</button>
              <button className="btn btn-primary" disabled={saving}>{saving ? 'Adding…' : 'Add user'}</button>
            </div>
          </form>
        </Modal>
      ) : null}
      <div className="page">
        <div className="toolbar-row" style={{ marginBottom: 16 }}>
          <input
            className="input"
            style={{ maxWidth: 280 }}
            aria-label="Search users"
            placeholder="Search name or email…"
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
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
            <EmptyState title="No users match this search" />
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((u) => (
                  <tr key={u.id}>
                    <td style={{ fontWeight: 600 }}>{u.fullName}</td>
                    <td style={{ color: 'var(--text-faint)' }}>{u.email}</td>
                    <td>
                      <select
                        className="select"
                        style={{ width: 130 }}
                        aria-label={`Role for ${u.fullName}`}
                        value={u.role}
                        disabled={rowBusy === u.id}
                        onChange={(e) => changeRole(u.id, e.target.value as Role)}
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <span className={`badge badge-status ${u.isActive ? 'is-resolved' : ''}`}>
                        {u.isActive ? 'Active' : 'Deactivated'}
                      </span>
                    </td>
                    <td>
                      <button
                        className={`btn btn-sm ${u.isActive ? 'btn-danger' : 'btn-secondary'}`}
                        disabled={rowBusy === u.id || u.id === me?.id}
                        onClick={() => toggleActive(u.id, !u.isActive)}
                      >
                        {u.isActive ? 'Deactivate' : 'Reactivate'}
                      </button>
                    </td>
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
