import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import type { Role } from '../types';

export default function RequireRole({ roles }: { roles: Role[] }) {
  const { user } = useAuth();
  if (!user || !roles.includes(user.role)) {
    return <Navigate to="/dashboard" replace />;
  }
  return <Outlet />;
}
