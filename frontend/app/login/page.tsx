'use client';
import { useState } from 'react';
import { api, setToken } from '@/lib/api';

const DEMO = [
  ['admin@demohotel.pk', 'Admin (all rights, both hotels)'],
  ['bilal@demohotel.pk', 'Reservations (both hotels)'],
  ['sara@demohotel.pk', 'Front Office: check-in/out, folio (Lahore only)'],
  ['manager@demohotel.pk', 'Duty Manager: override, reversals PIN 1234, night audit'],
];

export default function Login() {
  const [email, setEmail] = useState('admin@demohotel.pk');
  const [password, setPassword] = useState('demo123');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const r = await api<{ token: string }>('/auth/login', { method: 'POST', body: { email, password } });
      setToken(r.token); localStorage.removeItem('pms_pid'); location.href = '/frontdesk';
    } catch (x: any) { setErr(x.message); setBusy(false); }
  };
  return (
    <div className="login">
      <form className="card" onSubmit={submit}>
        <div className="card-h"><span className="card-t">Demo Hotel PMS · Sign in</span></div>
        <div className="card-b stack">
          <label className="stack" style={{ gap: 4 }}>Email<input className="inp" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></label>
          <label className="stack" style={{ gap: 4 }}>Password<input className="inp" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></label>
          {err && <div className="err">{err}</div>}
          <button className="btn pri" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <div className="muted">Demo users (password <b>demo123</b>):</div>
          {DEMO.map(([e, l]) => <button type="button" key={e} className="plan" onClick={() => setEmail(e)}><b>{e}</b><span className="muted">{l}</span></button>)}
        </div>
      </form>
    </div>
  );
}
