import { NavLink } from 'react-router-dom';
import { LayoutGrid, Siren, ShieldCheck, ScrollText, BellRing, FolderOpen, Users, CreditCard, Building2 } from 'lucide-react';
import { useAuth, isOpsRole } from '../../lib/auth';
import { Wordmark } from '../brand/Logo';

const linkClass = ({ isActive }: { isActive: boolean }) => `side-link ${isActive ? 'active' : ''}`;

export default function Sidebar() {
  const { user, logout } = useAuth();
  const canManage = isOpsRole(user?.role);

  return (
    <aside className="sidebar">
      <NavLink to="/dashboard" className="brand" aria-label="IncidentFlow dashboard">
        <Wordmark />
      </NavLink>
      <nav className="side-nav" aria-label="Main">

      <div className="nav-group-label">Operations</div>
      <NavLink to="/dashboard" className={linkClass}>
        <LayoutGrid /> Dashboard
      </NavLink>
      <NavLink to="/app/incidents" className={linkClass}>
        <Siren /> Incidents
      </NavLink>

      {canManage ? (
        <>
          <div className="nav-group-label">Admin</div>
          <NavLink to="/admin" end className={linkClass}>
            <ShieldCheck /> Overview
          </NavLink>
          <NavLink to="/admin/users" className={linkClass}>
            <Users /> Users
          </NavLink>
          <NavLink to="/admin/audit" className={linkClass}>
            <ScrollText /> Audit log
          </NavLink>
          <NavLink to="/admin/notifications" className={linkClass}>
            <BellRing /> Notifications
          </NavLink>
          <NavLink to="/admin/files" className={linkClass}>
            <FolderOpen /> Files
          </NavLink>
          <NavLink to="/admin/billing" className={linkClass}>
            <CreditCard /> Billing
          </NavLink>
        </>
      ) : null}

      {user?.platform ? (
        <>
          <div className="nav-group-label">IncidentFlow</div>
          <NavLink to="/platform" className={linkClass}>
            <Building2 /> Platform
          </NavLink>
        </>
      ) : null}
      </nav>

      <div className="sidebar-footer">
        <div className="user-chip">
          <span className="user-avatar">{user?.fullName?.slice(0, 1).toUpperCase() ?? '?'}</span>
          <div className="user-meta">
            <div className="user-name">{user?.fullName}</div>
            <div className="user-role">
              {user?.role}
              {user?.organization ? ` · ${user.organization.name}` : ''}
            </div>
          </div>
        </div>
        <button className="logout-btn" onClick={() => void logout()}>
          Sign out
        </button>
        <div className="sidebar-credit">IncidentFlow by Chaitanya Batole</div>
      </div>
    </aside>
  );
}
