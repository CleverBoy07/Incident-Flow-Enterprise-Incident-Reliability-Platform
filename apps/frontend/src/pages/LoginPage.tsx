import { FormEvent, useState } from 'react';
import { api, setToken } from '../lib/api';

export default function LoginPage() {
  const [email, setEmail] = useState('admin@acme.io');
  const [password, setPassword] = useState('Password@123');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<string>('');

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setResult('');

    try {
      // expected auth route via nginx: /auth/login
      const res = await api.post('/auth/login', { email, password });
      const token = res.data?.accessToken ?? res.data?.token ?? null;
      if (token) {
        localStorage.setItem('accessToken', token);
        setToken(token);
      }
      setResult('Login success');
    } catch (err: any) {
      setResult(err?.response?.data?.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="mx-auto max-w-md rounded-xl border border-slate-800 bg-slate-900 p-6">
      <h1 className="text-xl font-semibold">Sign in</h1>
      <p className="mt-1 text-sm text-slate-400">Use your account credentials.</p>

      <form className="mt-6 space-y-4" onSubmit={onSubmit}>
        <div>
          <label className="mb-1 block text-sm text-slate-300">Email</label>
          <input
            className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 outline-none ring-blue-500 focus:ring"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>

        <div>
          <label className="mb-1 block text-sm text-slate-300">Password</label>
          <input
            className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 outline-none ring-blue-500 focus:ring"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>

        <button
          disabled={loading}
          className="w-full rounded-md bg-blue-600 px-4 py-2 font-medium hover:bg-blue-500 disabled:opacity-60"
        >
          {loading ? 'Signing in...' : 'Login'}
        </button>

        {result ? <p className="text-sm text-slate-300">{result}</p> : null}
      </form>
    </section>
  );
}