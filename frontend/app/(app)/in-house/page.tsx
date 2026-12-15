'use client';
import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { rs } from '@/lib/fmt';
import { onDataChanged } from '@/lib/events';
import { Empty, KpiTag, VipTag, thDark } from '@/components/ui';

/** Registered in-house guests. */
export default function InHouse() {
  const { pid, property } = useSession();
  const router = useRouter();
  const bd = property!.business_date;
  const [rows, setRows] = useState<any[] | null>(null);
  const [grid, setGrid] = useState<any>(null);
  const [q, setQ] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try {
      const [r, g] = await Promise.all([api<any[]>(`/p/${pid}/reservations?status=in_house`), api(`/p/${pid}/availability?from=${bd}&days=1`)]);
      setRows(r); setGrid(g); setErr('');
    } catch (e: any) { setErr(e.message); }
  }, [pid, bd]);
  useEffect(() => { load(); return onDataChanged(load); }, [load]);

  if (err) return <div className="text-rose-700 text-xs">{err}</div>;
  if (!rows || !grid) return <div className="text-slate-500 text-xs">Loading…</div>;
  const sum = (k: string) => grid.types.reduce((s: number, t: any) => s + (grid.cells[t.id][bd]?.[k] || 0), 0);
  const rate = (r: any) => (r.nights ? r.room_total / r.nights : 0);
  const nightly = rows.reduce((s, r) => s + rate(r), 0);
  const ledger = rows.reduce((s, r) => s + Number(r.grand_total || 0), 0);
  const ql = q.trim().toLowerCase();
  const list = rows.filter((r) => !ql || [r.room_numbers, r.guest_name, r.res_no, r.company, r.id_no].some((x) => String(x || '').toLowerCase().includes(ql)));
  const roomCount = rows.reduce((s, r) => s + r.rooms, 0);

  return (
    <section className="space-y-4">
      <div className="bg-white border border-[#e2e8f0] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div>
          <h1 className="text-sm font-bold text-[#0f172a] uppercase tracking-wide">In-House Registered Guests & Active Stays</h1>
          <p className="text-[11px] text-slate-500">Click any guest row to open the guest profile and reservation file.</p>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter Room #, Guest Name, Conf #, Company..."
          className="w-full sm:w-72 border border-[#cbd5e1] rounded-lg px-3 py-1.5 text-xs bg-[#f8fafc] focus:bg-white focus:outline-none focus:border-[#1e3a8a]" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <KpiTag label="In-House Rooms" value={`${roomCount} Rooms (${Math.round((100 * sum('booked')) / Math.max(1, sum('total') - sum('ooo')))}%)`} tag="OCCUPIED" tone="blue" />
        <KpiTag label="Nightly Room Revenue" value={rs(nightly)} tag="ADR" tone="emerald" />
        <KpiTag label="In-House Stay Value" value={rs(ledger)} tag="RECEIVABLE" tone="rose" />
        <KpiTag label="Due-Out Today" value={`${rows.filter((r) => r.departure === bd).length} Departures`} tag="12:00 PM" tone="amber" />
      </div>
      <div className="bg-white border border-[#e2e8f0] rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse compact-table text-xs">
            <thead><tr className={thDark}><th>Room</th><th>Conf #</th><th>Guest Name & ID</th><th>Company</th><th>Arrival → Departure</th>
              <th className="text-right">Rate</th><th className="text-right">Nights</th><th className="text-right">Stay Total</th><th className="text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-[#e2e8f0]">{list.length ? list.map((r) => (
              <tr key={r.id} className="hover:bg-[#f8fafc] cursor-pointer" onClick={() => router.push(`/reservations/${r.id}`)}>
                <td className="font-mono font-bold text-[#1e3a8a]">{r.room_numbers || '—'} <span className="text-slate-400 font-normal">({r.types})</span></td>
                <td className="font-mono text-slate-600">{r.res_no}</td>
                <td><div className="font-semibold text-[#0f172a]">{r.guest_name}<VipTag vip={r.vip} /></div><div className="text-[10px] text-slate-500 font-mono">{r.id_no || r.phone || ''}</div></td>
                <td className="text-slate-700">{r.company || '—'}</td>
                <td className={`font-mono text-[11px] ${r.departure === bd ? 'text-amber-700 font-bold' : ''}`}>{r.arrival} → {r.departure}</td>
                <td className="text-right font-mono">{rs(rate(r))}</td>
                <td className="text-right font-mono">{r.nights}</td>
                <td className="text-right font-mono font-bold text-[#0f172a]">{rs(r.grand_total)}</td>
                <td className="text-right space-x-1" onClick={(e) => e.stopPropagation()}>
                  <button onClick={() => router.push(`/reservations/${r.id}`)} className="px-2.5 py-1 rounded bg-[#1e3a8a] hover:bg-blue-800 text-white text-[11px] font-semibold">Guest File</button>
                  <button onClick={() => router.push(`/reservations/${r.id}?print=1`)} className="px-2 py-1 rounded border border-[#e2e8f0] hover:bg-slate-50 text-[11px] font-medium">Slip</button>
                </td>
              </tr>)) : <Empty cols={9} text="No in-house guests match your search filter." />}</tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
