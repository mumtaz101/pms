'use client';
import { useState } from 'react';
import { api, setToken } from '@/lib/api';

const DEMO = [
  ['admin@demohotel.pk', 'Admin', 'All rights, both hotels'],
  ['bilal@demohotel.pk', 'Reservations', 'Both hotels'],
  ['sara@demohotel.pk', 'Front Office', 'Lahore only'],
  ['manager@demohotel.pk', 'Duty Manager', 'Can override restrictions'],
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
      setToken(r.token); localStorage.removeItem('pms_pid'); location.href = '/dashboard';
    } catch (x: any) { setErr(x.message); setBusy(false); }
  };
  const inp = 'w-full h-9 border border-[#cbd5e1] rounded-lg px-3 text-xs text-[#0f172a] bg-white focus:outline-none focus:border-[#1e3a8a]';
  return (
    <div className="flex-1 flex flex-col">
      <header className="bg-[#0f172a] text-white px-4 py-2.5 flex items-center gap-3 shadow-md">
        <div className="w-8 h-8 rounded bg-[#1e3a8a] border border-blue-400/40 flex items-center justify-center font-bold text-xs">DH</div>
        <div className="leading-tight"><div className="font-bold text-sm">Demo Hotel PMS</div><div className="text-[10px] text-slate-400">Enterprise Edition</div></div>
      </header>
      <main className="flex-1 flex items-center justify-center p-4">
        <form onSubmit={submit} className="bg-white border border-[#e2e8f0] rounded-xl shadow-sm w-full max-w-sm overflow-hidden">
          <div className="bg-[#0f172a] text-white px-4 py-3"><h1 className="text-xs font-bold uppercase tracking-wider">Sign in</h1></div>
          <div className="p-4 space-y-3">
            <div><label className="block text-[11px] font-semibold text-slate-700 mb-1">Email</label><input className={inp} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" /></div>
            <div><label className="block text-[11px] font-semibold text-slate-700 mb-1">Password</label><input className={inp} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" /></div>
            {err && <div className="bg-rose-50 border border-rose-200 text-rose-700 rounded-lg px-3 py-2 text-xs font-medium">{err}</div>}
            <button className="w-full bg-[#1e3a8a] hover:bg-blue-800 text-white rounded-lg py-2 text-xs font-semibold disabled:opacity-50" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            <div className="pt-2 border-t border-[#e2e8f0]">
              <div className="text-[11px] text-slate-500 mb-1.5">Demo users (password <b className="font-mono">demo123</b>)</div>
              <div className="space-y-1">
                {DEMO.map(([e, role, note]) => (
                  <button type="button" key={e} onClick={() => setEmail(e)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${email === e ? 'border-[#1e3a8a] bg-blue-50' : 'border-[#e2e8f0] hover:bg-slate-50'}`}>
                    <span className="font-mono font-semibold text-[#0f172a]">{e}</span><span className="text-[10px] text-slate-500 text-right">{role} · {note}</span>
                  </button>))}
              </div>
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
