'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useSession } from '@/lib/session';
import { api } from '@/lib/api';
import { dmy } from '@/lib/fmt';
import { Toaster, toast } from '@/lib/toast';
import { onDataChanged, openBooking } from '@/lib/events';
import { BookingDialog } from './BookingDialog';

type Badge = 'res' | 'inhouse' | null;
const NAV: { href: string; label: string; perm: string; badge?: Badge; tag?: [string, string] }[] = [
  { href: '/dashboard', label: 'Dashboard', perm: 'availability.view' },
  { href: '/tape-chart', label: 'Tape Chart', perm: 'availability.view' },
  { href: '/reservations', label: 'Reservations & Files', perm: 'reservations.view', badge: 'res' },
  { href: '/groups', label: 'Group Reservations', perm: 'reservations.view' },
  { href: '/in-house', label: 'In-House Guests', perm: 'reservations.view', badge: 'inhouse' },
  { href: '/cashiering', label: 'Folio & Cashiering', perm: 'reservations.view' },
  { href: '/housekeeping', label: 'Housekeeping', perm: 'availability.view' },
  { href: '/reports', label: 'Reports & Night Audit', perm: 'reservations.view', tag: ['EOD', 'bg-blue-50 text-[#1e3a8a] border-blue-200'] },
  { href: '/master-data', label: 'Master Data & Setup', perm: 'setup.view', tag: ['SQL / SETUP', 'bg-amber-50 text-amber-800 border-amber-200'] },
];
const ROLE: Record<string, string> = { admin: 'Admin', duty_manager: 'Duty Manager', reservations: 'Reservations', front_office: 'Front Office' };

export function Shell({ children }: { children: React.ReactNode }) {
  const { me, property, pid, setPid, can, logout } = useSession();
  const path = usePathname();
  const router = useRouter();
  const [db, setDb] = useState<boolean | null>(null);
  const [counts, setCounts] = useState<{ res: number; inhouse: number }>({ res: 0, inhouse: 0 });
  const [q, setQ] = useState('');

  // API / SQL Server link status
  useEffect(() => {
    const ping = () => fetch('/api/health').then((r) => setDb(r.ok)).catch(() => setDb(false));
    ping();
    const t = setInterval(ping, 30000);
    return () => clearInterval(t);
  }, []);

  // Tab badges: active bookings from today, and guests in house
  useEffect(() => {
    if (!can('reservations.view')) return;
    const load = () => Promise.all([
      api<any[]>(`/p/${pid}/reservations?status=confirmed,tentative,in_house&from=${property!.business_date}`),
      api<any[]>(`/p/${pid}/reservations?status=in_house`),
    ]).then(([a, b]) => setCounts({ res: a.length, inhouse: b.length })).catch(() => undefined);
    load();
    return onDataChanged(load);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, property?.business_date]);

  const find = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || !q.trim()) return;
    router.push('/reservations?q=' + encodeURIComponent(q.trim()));
  };

  return (
    <>
      <header className="bg-[#0f172a] text-white border-b border-slate-800 sticky top-0 z-40">
        <div className="px-4 h-12 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <div className="w-7 h-7 rounded bg-[#1e3a8a] border border-blue-400/40 flex items-center justify-center font-bold text-xs text-white">DH</div>
              <div className="leading-none">
                <span className="font-bold text-sm tracking-tight text-white">Demo Hotel PMS</span>
                <span className="block text-[10px] text-slate-400">Enterprise Edition</span>
              </div>
            </div>
            <span className="text-slate-700 hidden sm:inline">|</span>
            <div className="hidden sm:flex items-center gap-2 bg-slate-900 border border-slate-700/80 pl-2.5 pr-1.5 py-0.5 rounded text-xs min-w-0">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
              <select value={property!.id} onChange={(e) => setPid(Number(e.target.value))} aria-label="Hotel"
                className="bg-transparent font-semibold text-slate-100 truncate focus:outline-none cursor-pointer max-w-[260px]">
                {me!.properties.map((p) => <option key={p.id} value={p.id} className="text-slate-900">{p.name}</option>)}
              </select>
              <span className="font-mono text-[10px] px-1.5 bg-[#1e3a8a] text-blue-200 rounded">PKR</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="hidden xl:flex items-center relative">
              <input type="text" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={find} placeholder="Find Guest, Conf #, Phone..."
                className="bg-slate-900 border border-slate-700 rounded pl-7 pr-2.5 py-1 text-xs text-white placeholder-slate-400 w-48 focus:outline-none focus:border-blue-400" />
              <svg className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
            </div>
            <span title="Link between the app and the SQL Server database"
              className={`hidden sm:flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-mono border ${db === false ? 'bg-rose-950/90 border-rose-500/40 text-rose-300' : 'bg-emerald-950/90 border-emerald-500/40 text-emerald-300'}`}>
              <span className={`w-2 h-2 rounded-full ${db === false ? 'bg-rose-400' : 'bg-emerald-400 animate-pulse'}`} />
              {db === false ? 'SQL Server: Offline' : 'SQL Server: Connected'}
            </span>
            <div className="hidden md:flex items-center bg-slate-900 border border-slate-700 rounded px-2.5 py-1 text-xs" title="Business date">
              <span className="text-slate-400 mr-1">Date:</span>
              <span className="font-mono font-semibold text-slate-100">{dmy(property!.business_date)}</span>
            </div>
            {can('reservations.create') && (
              <button onClick={() => openBooking()} className="bg-[#1e3a8a] hover:bg-blue-700 border border-blue-500/40 text-white text-xs font-medium px-3 py-1.5 rounded flex items-center gap-1.5">
                + New Booking
              </button>)}
            <div className="hidden lg:flex items-center gap-2 pl-2 ml-1 border-l border-slate-700 text-[11px] leading-tight">
              <div className="text-right"><div className="font-semibold text-slate-100">{me!.name}</div><div className="text-slate-400">{ROLE[property!.role] || property!.role}</div></div>
              <button onClick={logout} className="px-2 py-1 rounded border border-slate-600 text-slate-200 hover:bg-slate-800">Sign out</button>
            </div>
          </div>
        </div>

        <nav className="bg-white text-slate-700 px-4 flex items-center gap-1 overflow-x-auto border-b border-[#e2e8f0]" aria-label="Modules">
          {NAV.map((n) => {
            const on = path === n.href || path.startsWith(n.href + '/');
            const cls = `px-3 py-2.5 text-xs border-b-2 flex items-center gap-1.5 whitespace-nowrap ${on ? 'font-semibold border-[#1e3a8a] text-[#1e3a8a]' : 'font-medium border-transparent text-slate-600 hover:text-slate-900'}`;
            const inner = (
              <>
                <span>{n.label}</span>
                {n.badge === 'res' && <span className="px-1.5 rounded-full bg-slate-100 text-slate-700 font-mono text-[10px]">{counts.res >= 300 ? '300+' : counts.res}</span>}
                {n.badge === 'inhouse' && <span className="px-1.5 rounded-full bg-blue-50 text-[#1e3a8a] font-mono text-[10px] border border-blue-200">{counts.inhouse}</span>}
                {n.tag && <span className={`px-1.5 rounded border text-[9px] font-bold ${n.tag[1]}`}>{n.tag[0]}</span>}
              </>);
            return can(n.perm)
              ? <Link key={n.href} href={n.href} className={cls}>{inner}</Link>
              : <button key={n.href} className={cls + ' opacity-40'} title="No access" onClick={() => toast('No access to ' + n.label, 'warn')}>{inner}</button>;
          })}
        </nav>
      </header>

      <main className="flex-1 p-4 w-full max-w-[1600px] mx-auto">{children}</main>
      <BookingDialog />
      <Toaster />
    </>
  );
}
