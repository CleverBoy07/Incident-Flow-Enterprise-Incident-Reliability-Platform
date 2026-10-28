import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './lib/auth';
import RequireAuth from './routes/RequireAuth';
import RequireRole from './routes/RequireRole';
import AppShell from './components/layout/AppShell';
import ErrorBoundary from './components/ui/ErrorBoundary';
import Spinner from './components/ui/Spinner';
import LandingPage from './pages/public/LandingPage';
import AuthPage from './pages/auth/AuthPage';
import RequirePlatform from './routes/RequirePlatform';
import { AcceptInvitePage, ForgotPasswordPage, ResetPasswordPage } from './pages/auth/AccountPages';
import LegalPage from './pages/public/LegalPage';

// Route-level code splitting keeps the public landing/login bundle small.
const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const IncidentsListPage = lazy(() => import('./pages/incidents/IncidentsListPage'));
const IncidentDetailPage = lazy(() => import('./pages/incidents/IncidentDetailPage'));
const AdminOverviewPage = lazy(() => import('./pages/admin/AdminOverviewPage'));
const UsersPage = lazy(() => import('./pages/admin/UsersPage'));
const AuditLogPage = lazy(() => import('./pages/admin/AuditLogPage'));
const NotificationsPage = lazy(() => import('./pages/admin/NotificationsPage'));
const FilesPage = lazy(() => import('./pages/admin/FilesPage'));
const BillingPage = lazy(() => import('./pages/admin/BillingPage'));
const PlatformPage = lazy(() => import('./pages/platform/PlatformPage'));

function PageFallback() {
  return (
    <div className="page" aria-busy="true">
      <Spinner />
    </div>
  );
}

function Routed() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageFallback />}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<AuthPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/accept-invite" element={<AcceptInvitePage />} />
          <Route path="/terms" element={<LegalPage doc="terms" />} />
          <Route path="/privacy" element={<LegalPage doc="privacy" />} />
          <Route path="/refunds" element={<LegalPage doc="refunds" />} />

          <Route element={<RequireAuth />}>
            <Route element={<AppShell />}>
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/app/incidents" element={<IncidentsListPage />} />
              <Route path="/app/incidents/:incidentId" element={<IncidentDetailPage />} />

              <Route element={<RequireRole roles={['OWNER', 'ADMIN']} />}>
                <Route path="/admin" element={<AdminOverviewPage />} />
                <Route path="/admin/users" element={<UsersPage />} />
                <Route path="/admin/audit" element={<AuditLogPage />} />
                <Route path="/admin/notifications" element={<NotificationsPage />} />
                <Route path="/admin/files" element={<FilesPage />} />
                <Route path="/admin/billing" element={<BillingPage />} />
              </Route>

              <Route element={<RequirePlatform />}>
                <Route path="/platform" element={<PlatformPage />} />
              </Route>
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <Routed />
    </AuthProvider>
  );
}
