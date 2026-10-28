import { Navigate, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';

/** Platform-operator area. The server enforces this too; this only hides UI. */
export default function RequirePlatform() {
  const { user } = useAuth();
  return user?.platform ? <Outlet /> : <Navigate to="/dashboard" replace />;
}
