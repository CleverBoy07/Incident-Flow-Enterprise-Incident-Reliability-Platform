import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Topbar from '../../components/layout/Topbar';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import Spinner from '../../components/ui/Spinner';

export default function AdminOverviewPage() {
  const { user } = useAuth();
  const [auditCount, setAuditCount] = useState<number | null>(null);
  const [notifCount, setNotifCount] = useState<number | null>(null);
  const [userCount, setUserCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!user) return;
    const run = async () => {
      setLoading(true);
      try {
        const [auditRes, notifRes, usersRes] = await Promise.all([
          api.get('/audit', { params: { limit: 1 } }),
          api.get('/notifications', { params: { limit: 1 } }),
          api.get('/auth/users', { params: { limit: 1 } })
        ]);
        const audit = auditRes.data;
        const notif = notifRes.data;
        const users = usersRes.data;
        setAuditCount(typeof audit?.total === 'number' ? audit.total : (Array.isArray(audit) ? audit.length : audit?.items?.length ?? null));
        setNotifCount(typeof notif?.total === 'number' ? notif.total : (Array.isArray(notif) ? notif.length : notif?.items?.length ?? null));
        setUserCount(typeof users?.total === 'number' ? users.total : (Array.isArray(users) ? users.length : users?.items?.length ?? null));
      } catch (e) {
        setError(errorMessage(e, 'Failed to load admin overview'));
      } finally {
        setLoading(false);
      }
    };
    run();
  }, [user]);

  return (
    <>
      <Topbar title="Admin overview" subtitle="Operational surfaces for your organization" />
      <div className="page">
        {error ? <div className="error-banner">{error}</div> : null}
        {loading ? (
          <Spinner />
        ) : (
          <div className="metric-grid">
            <Link to="/admin/users" className="metric-card" style={{ textDecoration: 'none' }}>
              <div className="metric-label">Users</div>
              <div className="metric-value">{userCount ?? '—'}</div>
              <div className="metric-hint">Manage roles & access →</div>
            </Link>
            <Link to="/admin/audit" className="metric-card" style={{ textDecoration: 'none' }}>
              <div className="metric-label">Audit entries</div>
              <div className="metric-value">{auditCount ?? '—'}</div>
              <div className="metric-hint">View the full trail →</div>
            </Link>
            <Link to="/admin/notifications" className="metric-card" style={{ textDecoration: 'none' }}>
              <div className="metric-label">Notifications sent</div>
              <div className="metric-value">{notifCount ?? '—'}</div>
              <div className="metric-hint">Send or review →</div>
            </Link>
            <Link to="/admin/files" className="metric-card" style={{ textDecoration: 'none' }}>
              <div className="metric-label">Files</div>
              <div className="metric-value">—</div>
              <div className="metric-hint">Browse by incident →</div>
            </Link>
          </div>
        )}
      </div>
    </>
  );
}
