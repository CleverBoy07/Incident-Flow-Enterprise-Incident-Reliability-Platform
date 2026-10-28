import { FormEvent, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Wordmark } from '../../components/brand/Logo';
import { useAuth } from '../../lib/auth';

type Mode = 'login' | 'register';

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

export default function AuthPage() {
  const { user, login, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();

  const [mode, setMode] = useState<Mode>(params.get('mode') === 'register' ? 'register' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [orgSlug, setOrgSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (user) {
    const from = (location.state as { from?: Location })?.from?.pathname ?? '/dashboard';
    return <Navigate to={from} replace />;
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'login') {
        await login(email, password);
      } else {
        await register({ email, password, fullName, organizationName: orgName, organizationSlug: orgSlug });
      }
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const switchMode = (next: Mode) => {
    setMode(next);
    setError('');
  };

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <Link to="/" className="auth-brand" aria-label="IncidentFlow home">
          <Wordmark byline />
        </Link>
        <h1 className="auth-title">{mode === 'login' ? 'Sign in to operate' : 'Set up your workspace'}</h1>
        <p className="auth-sub">
          {mode === 'login'
            ? 'Pick up incidents where your team left off.'
            : 'Create a new organization and its owner account. Teammates are added by an owner or admin.'}
        </p>

        {error ? (
          <div className="error-banner" role="alert">
            {error}
          </div>
        ) : null}

        <form onSubmit={onSubmit} noValidate={false}>
          {mode === 'register' ? (
            <div className="field">
              <label className="field-label" htmlFor="fullName">
                Full name
              </label>
              <input id="fullName" className="input" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={120} required />
            </div>
          ) : null}

          <div className="field">
            <label className="field-label" htmlFor="email">
              Work email
            </label>
            <input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="password">
              Password
            </label>
            <input
              id="password"
              className="input"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={10}
              maxLength={128}
              aria-describedby={mode === 'register' ? 'password-hint' : undefined}
              required
            />
            {mode === 'login' ? (
              <p className="field-hint">
                <Link to="/forgot-password">Forgot password?</Link>
              </p>
            ) : null}
            {mode === 'register' ? (
              <p id="password-hint" className="field-hint">
                At least 10 characters with upper- and lowercase letters and a number.
              </p>
            ) : null}
          </div>

          {mode === 'register' ? (
            <>
              <div className="field">
                <label className="field-label" htmlFor="orgName">
                  Organization name
                </label>
                <input
                  id="orgName"
                  className="input"
                  value={orgName}
                  onChange={(e) => {
                    setOrgName(e.target.value);
                    if (!slugTouched) setOrgSlug(slugify(e.target.value));
                  }}
                  maxLength={120}
                  required
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="orgSlug">
                  Organization URL name
                </label>
                <input
                  id="orgSlug"
                  className="input"
                  value={orgSlug}
                  onChange={(e) => {
                    setSlugTouched(true);
                    setOrgSlug(slugify(e.target.value));
                  }}
                  pattern="[a-z0-9][a-z0-9-]{1,46}[a-z0-9]"
                  placeholder="acme-corp"
                  aria-describedby="slug-hint"
                  required
                />
                <p id="slug-hint" className="field-hint">
                  3–48 lowercase letters, numbers, or hyphens. Must be unique.
                </p>
              </div>
            </>
          ) : null}

          <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create workspace'}
          </button>
        </form>

        {mode === 'register' ? (
          <p className="field-hint" style={{ marginTop: 12 }}>
            By creating a workspace you agree to the <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy Policy</Link>. Includes a free trial — no card
            required.
          </p>
        ) : null}
        <div className="auth-switch">
          {mode === 'login' ? (
            <>
              New organization?{' '}
              <button type="button" onClick={() => switchMode('register')}>
                Create one
              </button>
            </>
          ) : (
            <>
              Already have an account?{' '}
              <button type="button" onClick={() => switchMode('login')}>
                Sign in
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
