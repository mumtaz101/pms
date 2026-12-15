'use client';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { addDays, rs } from '@/lib/fmt';
import { dataChanged, onDataChanged, openBooking } from '@/lib/events';
import { toast } from '@/lib/toast';
import { confirmTentative } from '@/lib/actions';
import { Empty, KpiTag, StatusPill, VipTag, btn, thDark } from '@/components/ui';

const FILTERS = [
  ['all', 'All', ''], ['arrivals', 'Arrivals Today', 'confirmed,tentative'], ['confirmed', 'Confirmed', 'confirmed'], ['tentative', 'Tentative', 'tentative'],
  ['in_house', 'In-House', 'in_house'], ['checked_out', 'Checked-Out', 'checked_out'], ['cancelled', 'Cancelled', 'cancelled,no_show'],
] as const;
const PER_PAGE = 6;
const ACCENT: Record<string, string> = { in_house: 'border-t-[#1e3a8a]', confirmed: 'border-t-emerald-600', tentative: 'border-t-amber-500' };

function Reservations() {
  const { pid, property, can } = useSession();
  const router = useRouter();
  const sp = useSearchParams();
  const bd = property!.business_date;
  const [filter, setFilter] = useState<string>(sp.get('tab') || 'all');
  const [q, setQ] = useState(sp.get('q') || '');
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<any[] | null>(null);
  const [kpi, setKpi] = useState({ arr: 0, dep: 0, ih: 0, tn: 0 });
  const [err, setErr] = useState('');

  useEffect(() => { if (sp.get('q') !== null) setQ(sp.get('q') || ''); if (sp.get('tab')) setFilter(sp.get('tab')!); }, [sp]);

  const load = useCallback(async () => {
    try {
      const f = FILTERS.find((x) => x[0] === filter)!;
      const p = new URLSearchParams();
      if (f[2]) p.set('status', f[2]);
      if (filter === 'arrivals') p.set('arrival', bd);
      else if (filter === 'all' && !q) p.set('from', addDays(bd, -30));
      else if (filter === 'checked_out' || filter === 'cancelled') { if (!q) p.set('from', addDays(bd, -60)); }
      if (q.trim()) p.set('q', q.trim());
      const [list, ih, arr, tn] = await Promise.all([
        api<any[]>(`/p/${pid}/reservations?${p}`),
        api<any[]>(`/p/${pid}/reservations?status=in_house`),
        api<any[]>(`/p/${pid}/reservations?arrival=${bd}&status=confirmed,tentative`),
        api<any[]>(`/p/${pid}/reservations?status=tentative&from=${bd}`),
      ]);
      setRows(list); setErr('');
      setKpi({ arr: arr.length, dep: ih.filter((r) => r.departure === bd).length, ih: ih.length, tn: tn.length });
    } catch (e: any) { setErr(e.message); }
  }, [pid, bd, filter, q]);
  useEffect(() => { const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t); }, [load, q]);
  useEffect(() => onDataChanged(load), [load]);
  useEffect(() => setPage(1), [filter, q, pid]);

  const open = (id: number, extra = '') => router.push(`/reservations/${id}${extra}`);
  const edit = async (id: number) => { try { openBooking({ existing: await api(`/p/${pid}/reservations/${id}`) }); } catch (e: any) { toast(e.message, 'warn'); } };
  const confirm = async (r: any) => {
    try { await confirmTentative(pid, r.id); toast(`${r.res_no} confirmed`, 'success'); dataChanged(); } catch (e: any) { toast(e.message, 'warn'); }
  };

  // Active work first (in-house, confirmed, tentative), then history; nearest arrival first inside each group.
  const list = useMemo(() => [...(rows || [])].sort((a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || (a.arrival < b.arrival ? -1 : a.arrival > b.arrival ? 1 : 0)), [rows]);
  const pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
  const pg = Math.min(page, pages);
  const shown = list.slice((pg - 1) * PER_PAGE, pg * PER_PAGE);
  const avg = (r: any) => (r.nights ? r.room_total / r.nights / Math.max(1, r.rooms) : 0);
  const editable = (s: string) => ['tentative', 'confirmed', 'in_house'].includes(s);

  return (
    <section className="space-y-4">
      <div className="bg-white border border-[#e2e8f0] rounded-xl p-3.5 space-y-3 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-sm font-bold text-[#0f172a] uppercase tracking-wide">Reservations & Master Guest Files</h1>
            <p className="text-[11px] text-slate-500">Manage Confirmed, Tentative, In-House & Checked-Out reservations with instant Profile and Confirmation Slip printing.</p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center bg-[#f8fafc] border border-[#e2e8f0] rounded-lg p-0.5">
              {(['cards', 'table'] as const).map((v) => (
                <button key={v} onClick={() => setView(v)} className={`px-2.5 py-1 rounded-md text-xs ${view === v ? 'font-semibold bg-[#1e3a8a] text-white' : 'font-medium text-slate-600 hover:text-slate-900'}`}>{v === 'cards' ? 'Cards' : 'Table'}</button>))}
            </div>
            {can('reservations.create') && <button onClick={() => openBooking()} className={btn.pri}>+ New Reservation</button>}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <KpiTag label="Arrivals Today" value={`${kpi.arr} Expected`} tag="CHECK-IN" tone="emerald" />
          <KpiTag label="Departures Today" value={`${kpi.dep} Due Out`} tag="12:00 PM" tone="amber" />
          <KpiTag label="Currently In-House" value={`${kpi.ih} Occupied`} tag="ACTIVE" tone="blue" />
          <KpiTag label="Tentative / Option" value={`${kpi.tn} Holds`} tag="REVIEW" tone="slate" />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#e2e8f0]">
          <div className="flex flex-wrap items-center gap-1.5">{FILTERS.map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k)}
              className={`px-3 py-1.5 rounded-lg text-xs ${filter === k ? 'font-semibold bg-[#1e3a8a] text-white' : 'font-medium bg-[#f8fafc] text-slate-700 border border-[#e2e8f0]'}`}>{l}</button>))}</div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Conf #, Guest, ID, Phone, Company..."
            className="w-full sm:w-72 border border-[#cbd5e1] rounded-lg px-3 py-1.5 text-xs bg-[#f8fafc] focus:bg-white focus:outline-none focus:border-[#1e3a8a]" />
        </div>
      </div>

      {err && <div className="text-rose-700 text-xs">{err}</div>}
      {!rows ? <div className="text-slate-500 text-xs">Loading…</div> : view === 'cards' ? (
        <>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">{shown.length ? shown.map((r) => (
            <article key={r.id} className={`bg-white border border-[#e2e8f0] border-t-4 ${ACCENT[r.status] || 'border-t-slate-400'} rounded-xl p-4 shadow-sm hover:shadow-md transition flex flex-col justify-between gap-3`}>
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#e2e8f0] pb-2.5">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-mono text-[11px] font-bold">{r.res_no}</span>
                    {r.vip && <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-bold">{r.vip}</span>}
                    {r.company && <span className="px-2 py-0.5 rounded bg-blue-50 text-[#1e3a8a] border border-blue-200 text-[10px] font-semibold">{r.company}</span>}
                  </div>
                  <h3 className="text-base font-bold text-[#0f172a] tracking-tight mt-1">{r.guest_name}</h3>
                  <div className="text-[11px] text-slate-500 font-mono">ID: <strong className="text-slate-700">{r.id_no || 'N/A'}</strong> • Tel: <strong className="text-slate-700">{r.phone || 'N/A'}</strong></div>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <StatusPill status={r.status} />
                  <span className="text-[10px] font-medium text-slate-500">Source: <strong className="text-slate-700">{r.source}</strong></span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-stretch">
                <div className="sm:col-span-4 bg-[#f8fafc] border border-[#e2e8f0] rounded-lg p-2.5 flex flex-col justify-center">
                  <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500">Assigned Room{r.rooms > 1 ? 's' : ''}</span>
                  <div className="flex items-baseline gap-1.5 mt-0.5">
                    <span className="text-xl font-bold font-mono text-[#1e3a8a] truncate">{r.room_numbers || '—'}</span>
                    <span className="px-1.5 rounded bg-[#1e3a8a] text-white font-mono text-[10px] font-bold">{r.types}</span>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-700 truncate">{r.rooms} room{r.rooms === 1 ? '' : 's'}{r.room_numbers ? '' : ' · not assigned yet'}</span>
                </div>
                <div className="sm:col-span-8 bg-[#f8fafc] border border-[#e2e8f0] rounded-lg p-2.5 grid grid-cols-3 gap-2 text-[11px]">
                  <div><span className="text-[9px] font-bold uppercase text-slate-500 block">Check-In</span><strong className="font-mono text-[#0f172a]">{r.arrival}</strong></div>
                  <div><span className="text-[9px] font-bold uppercase text-slate-500 block">Check-Out</span><strong className="font-mono text-[#0f172a]">{r.departure}</strong></div>
                  <div><span className="text-[9px] font-bold uppercase text-slate-500 block">Duration</span>
                    <span className="px-2 rounded bg-blue-100 text-[#1e3a8a] font-mono font-bold text-[10px]">{r.nights}N • {r.meal_plans || r.plans}</span></div>
                  <div className="col-span-3 pt-1 border-t border-slate-200/70 flex items-center justify-between gap-2 text-[10.5px]">
                    <span className="text-slate-500">Pax: <strong className="text-slate-700 font-mono">{r.adults || 0}A/{r.children || 0}C</strong> · Plan: <strong className="text-slate-700 font-mono">{r.plans}</strong></span>
                    <span className="text-slate-600 truncate max-w-[220px]" title={r.notes || ''}>{r.notes || 'No special requests'}</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2 bg-slate-900 text-white rounded-lg px-3 py-2 font-mono">
                <div><span className="text-[9px] font-sans uppercase text-slate-400 block">Nightly Rate</span><strong className="text-xs font-bold text-slate-100">{rs(avg(r))}</strong></div>
                <div><span className="text-[9px] font-sans uppercase text-slate-400 block">Room Charges</span><strong className="text-xs font-bold text-blue-300">{rs(r.room_total)}</strong></div>
                <div><span className="text-[9px] font-sans uppercase text-slate-400 block">SC + Tax</span><strong className="text-xs font-bold text-emerald-400">{rs(r.grand_total - r.room_total)}</strong></div>
                <div className="text-right"><span className="text-[9px] font-sans uppercase text-slate-400 block">{r.cancel_fee !== null && r.cancel_fee !== undefined ? 'Cancel Fee' : 'Est. Stay Total'}</span>
                  <strong className="text-xs font-bold text-amber-300">{rs(r.cancel_fee ?? r.grand_total)}</strong></div>
              </div>

              <div className="pt-2 border-t border-[#e2e8f0] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button onClick={() => open(r.id)} className="px-3 py-1.5 rounded-lg bg-[#1e3a8a] hover:bg-blue-800 text-white text-xs font-semibold">Profile & File</button>
                  {r.status === 'tentative' && can('reservations.modify') && <button onClick={() => confirm(r)} className={btn.ok}>✓ Confirm</button>}
                </div>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => open(r.id, '?print=1')} className={btn.light}>Slip</button>
                  {editable(r.status) && can('reservations.modify') && <button onClick={() => edit(r.id)} className={btn.ghost}>Edit</button>}
                  {['tentative', 'confirmed'].includes(r.status) && can('reservations.cancel') && <button onClick={() => open(r.id, '?cancel=1')} className={btn.bad}>Cancel</button>}
                </div>
              </div>
            </article>))
            : <div className="xl:col-span-2 bg-white border border-[#e2e8f0] rounded-xl p-8 text-center text-slate-500">No reservations match the selected status or search filter.</div>}
          </div>
          {list.length > 0 && (
            <div className="bg-white border border-[#e2e8f0] rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shadow-sm">
              <div className="text-slate-600">Showing <strong className="text-[#0f172a]">{(pg - 1) * PER_PAGE + 1}–{Math.min(pg * PER_PAGE, list.length)}</strong> of <strong className="text-[#0f172a]">{list.length}{list.length >= 300 ? '+' : ''}</strong> reservations
                <span className="ml-2 text-slate-400">(Page {pg} of {pages})</span></div>
              <div className="flex items-center gap-2">
                <button disabled={pg <= 1} onClick={() => setPage(pg - 1)} className="px-3.5 py-1.5 rounded-lg border border-[#cbd5e1] bg-white hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none font-semibold text-[#0f172a]">← Previous</button>
                <button disabled={pg >= pages} onClick={() => setPage(pg + 1)} className="px-3.5 py-1.5 rounded-lg bg-[#1e3a8a] hover:bg-blue-800 disabled:opacity-40 disabled:pointer-events-none font-semibold text-white">Next →</button>
              </div>
            </div>)}
        </>
      ) : (
        <div className="bg-white border border-[#e2e8f0] rounded-xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse compact-table text-xs">
              <thead><tr className={thDark}><th>Conf #</th><th>Status</th><th>Guest & Company</th><th>ID / Passport</th><th>Room</th><th>Stay Dates</th><th>Plan</th>
                <th className="text-right">Rate</th><th className="text-right">Total</th><th className="text-right">Actions</th></tr></thead>
              <tbody className="divide-y divide-[#e2e8f0]">{list.length ? list.map((r) => (
                <tr key={r.id} className="hover:bg-[#f8fafc]">
                  <td className="font-mono font-bold text-[#1e3a8a]">{r.res_no}</td>
                  <td><StatusPill status={r.status} /></td>
                  <td><div className="font-semibold text-[#0f172a]">{r.guest_name}<VipTag vip={r.vip} /></div><div className="text-[10px] text-slate-500">{r.company || r.source}</div></td>
                  <td className="font-mono text-slate-600">{r.id_no || '—'}</td>
                  <td className="font-mono font-bold">{r.room_numbers || '—'} <span className="text-slate-500 font-normal">({r.types})</span></td>
                  <td className="font-mono text-[11px]">{r.arrival} → {r.departure}</td>
                  <td className="text-slate-600">{r.plans}</td>
                  <td className="text-right font-mono">{rs(avg(r))}</td>
                  <td className="text-right font-mono font-semibold text-[#0f172a]">{rs(r.grand_total)}</td>
                  <td className="text-right space-x-1">
                    <button onClick={() => open(r.id, '?print=1')} className="px-2 py-1 rounded border border-[#e2e8f0] hover:bg-slate-50 text-[11px] font-medium">Confirmation</button>
                    <button onClick={() => open(r.id)} className="px-2 py-1 rounded border border-blue-200 bg-blue-50 text-[#1e3a8a] text-[11px] font-semibold">Profile / File</button>
                    {r.status === 'tentative' && can('reservations.modify') && <button onClick={() => confirm(r)} className="px-2.5 py-1 rounded bg-[#1e3a8a] text-white text-[11px] font-semibold">Confirm</button>}
                  </td>
                </tr>)) : <Empty cols={10} text="No reservations match the selected status or search filter." />}</tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

const ORDER: Record<string, number> = { in_house: 0, confirmed: 1, tentative: 2, checked_out: 3, no_show: 4, cancelled: 5 };

export default function Page() {
  return <Suspense fallback={<div className="text-slate-500 text-xs">Loading…</div>}><Reservations /></Suspense>;
}
