import { Suspense } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import ErrorBoundary from '../ui/ErrorBoundary';
import Spinner from '../ui/Spinner';
import TrialBanner from '../billing/TrialBanner';

export default function AppShell() {
  const location = useLocation();
  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Sidebar />
      <main id="main" className="content" tabIndex={-1}>
        <TrialBanner />
        {/* Keyed by path so one broken page does not stick after navigating away. */}
        <ErrorBoundary key={location.pathname}>
          <Suspense
            fallback={
              <div className="page" aria-busy="true">
                <Spinner />
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>
    </div>
  );
}
