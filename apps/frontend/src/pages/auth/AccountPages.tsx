import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Wordmark } from '../../components/brand/Logo';
import { accountApi, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';

const PASSWORD_HINT = 'At least 10 characters with upper- and lowercase letters and a number.';

function Shell({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="auth-shell">
      <div className="auth-card">
        <Link to="/" className="auth-brand" aria-label="IncidentFlow home">
          <Wordmark byline />
        </Link>
        <h1 className="auth-title">{title}</h1>
        {sub ? <p className="auth-sub">{sub}</p> : null}
        {children}
      </div>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await accountApi.forgotPassword(email);
      setSent(true);
    } catch (err) {
      setError(errorMessage(err, 'Could not request a reset'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell title="Reset your password" sub="Enter your work email and we'll send you a link to choose a new password.">
      {sent ? (
        <div className="info-banner" role="status">
          If an account exists for {email}, a reset link is on its way. It expires in one hour.
        </div>
      ) : (
        <form onSubmit={submit}>
          {error ? (
            <div className="error-banner" role="alert">
              {error}
            </div>
          ) : null}
          <div className="field">
            <label className="field-label" htmlFor="fp-email">
              Work email
            </label>
            <input id="fp-email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
      <div className="auth-switch">
        <Link to="/login">Back to sign in</Link>
      </div>
    </Shell>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) return setError('Passwords do not match.');
    setBusy(true);
    setError('');
    try {
      await accountApi.resetPassword(token, password);
      setDone(true);
      setTimeout(() => navigate('/login', { replace: true }), 2500);
    } catch (err) {
      setError(errorMessage(err, 'Could not reset password'));
    } finally {
      setBusy(false);
    }
  };

  if (!token) {
    return (
      <Shell title="Invalid link">
        <p className="metric-hint">This reset link is incomplete. Request a new one.</p>
        <Link to="/forgot-password" className="btn btn-primary">
          Request a new link
        </Link>
      </Shell>
    );
  }

  return (
    <Shell title="Choose a new password" sub="All your existing sessions will be signed out.">
      {done ? (
        <div className="info-banner" role="status">
          Password updated. Redirecting to sign in…
        </div>
      ) : (
        <form onSubmit={submit}>
          {error ? (
            <div className="error-banner" role="alert">
              {error}
            </div>
          ) : null}
          <div className="field">
            <label className="field-label" htmlFor="rp-pass">
              New password
            </label>
            <input id="rp-pass" className="input" type="password" autoComplete="new-password" minLength={10} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="rp-hint" required />
            <p id="rp-hint" className="field-hint">
              {PASSWORD_HINT}
            </p>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="rp-confirm">
              Confirm password
            </label>
            <input id="rp-confirm" className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          </div>
          <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Saving…' : 'Set new password'}
          </button>
        </form>
      )}
    </Shell>
  );
}

export function AcceptInvitePage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const navigate = useNavigate();
  const { adoptSession } = useAuth();
  const [invite, setInvite] = useState<{ email: string; role: string; organizationName: string } | null>(null);
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) return setError('This invitation link is incomplete.');
    accountApi
      .lookupInvitation(token)
      .then(setInvite)
      .catch((e) => setError(errorMessage(e, 'This invitation link is invalid or has expired')));
  }, [token]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      adoptSession(await accountApi.acceptInvitation(token, fullName, password));
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(errorMessage(err, 'Could not accept invitation'));
      setBusy(false);
    }
  };

  return (
    <Shell
      title={invite ? `Join ${invite.organizationName}` : 'Accept invitation'}
      sub={invite ? `You've been invited as ${invite.role.toLowerCase()}. Set up your account to continue.` : undefined}
    >
      {error ? (
        <div className="error-banner" role="alert">
          {error}
        </div>
      ) : null}
      {invite ? (
        <form onSubmit={submit}>
          <div className="field">
            <label className="field-label" htmlFor="ai-email">
              Email
            </label>
            <input id="ai-email" className="input" value={invite.email} disabled />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="ai-name">
              Full name
            </label>
            <input id="ai-name" className="input" autoComplete="name" value={fullName} maxLength={120} onChange={(e) => setFullName(e.target.value)} required />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="ai-pass">
              Password
            </label>
            <input id="ai-pass" className="input" type="password" autoComplete="new-password" minLength={10} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="ai-hint" required />
            <p id="ai-hint" className="field-hint">
              {PASSWORD_HINT}
            </p>
          </div>
          <button className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Joining…' : 'Join workspace'}
          </button>
        </form>
      ) : null}
    </Shell>
  );
}
