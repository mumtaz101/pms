'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { rs } from '@/lib/fmt';
import { onDataChanged, openBooking } from '@/lib/events';
import { DarkCard, Empty, KpiTile, PageHead, btn, thLight } from '@/components/ui';

/** Front office command dashboard: today's KPIs, housekeeping, inventory, arrivals and in-house guests. */
export default function Dashboard() {
  const { pid, property, can } = useSession();
  const router = useRouter();
  const bd = property!.business_date;
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    try {
      const canRes = can('reservations.view');
      const [grid, tape, arrivals, inHouse] = await Promise.all([
        api(`/p/${pid}/availability?from=${bd}&days=1`),
        api(`/p/${pid}/tape-chart?from=${bd}&days=1`),
        canRes ? api<any[]>(`/p/${pid}/reservations?arrival=${bd}&status=confirmed,tentative`) : Promise.resolve([]),
        canRes ? api<any[]>(`/p/${pid}/reservations?status=in_house`) : Promise.resolve([]),
      ]);
      setD({ grid, tape, arrivals, inHouse }); setErr('');
    } catch (e: any) { setErr(e.message); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, bd]);
  useEffect(() => { load(); return onDataChanged(load); }, [load]);

  if (err) return <div className="text-rose-700 text-xs">{err}</div>;
  if (!d) return <div className="text-slate-500 text-xs">Loading…</div>;

  const { grid, tape, arrivals, inHouse } = d;
  const bar = grid.plans.find((p: any) => p.code === 'BAR') || grid.plans[0];
  const sum = (k: string) => grid.types.reduce((s: number, t: any) => s + (grid.cells[t.id][bd]?.[k] || 0), 0);
  const total = sum('total'), ooo = sum('ooo'), booked = sum('booked'), revenue = sum('revenue');
  const sellable = Math.max(1, total - ooo);
  const dueOut = inHouse.filter((r: any) => r.departure === bd).length;
  const oooRooms = new Set(tape.blocks.map((b: any) => b.room_id));
  const clean = tape.rooms.filter((r: any) => !oooRooms.has(r.id) && r.hk_status !== 'dirty').length;
  const dirty = tape.rooms.filter((r: any) => !oooRooms.has(r.id) && r.hk_status === 'dirty').length;
  const rooms = Math.max(1, tape.rooms.length);

  const kpis = [
    { label: 'Occupancy %', value: `${Math.round((100 * booked) / sellable)}%`, sub: `${booked} / ${total - ooo} Sellable`, border: 'border-l-[#1e3a8a]' },
    { label: 'In-House Guests', value: `${inHouse.length} Rooms`, sub: 'Active Stays', border: 'border-l-blue-600' },
    { label: 'Confirmed Arrivals', value: `${arrivals.length} Due`, sub: 'Ready for Check-In', border: 'border-l-emerald-600' },
    { label: 'Departures Due', value: `${dueOut} Out`, sub: '12:00 PM Check-Out', border: 'border-l-amber-500' },
    { label: 'ADR (Avg Rate)', value: rs(booked ? revenue / booked : 0), sub: 'Occupied Rooms', border: 'border-l-indigo-600' },
    { label: 'RevPAR', value: rs(revenue / sellable), sub: 'Per Available Room', border: 'border-l-cyan-600' },
  ];
  const hk = [
    { label: 'Clean & Ready', n: clean, color: 'bg-emerald-600' },
    { label: 'Dirty / Needs Service', n: dirty, color: 'bg-amber-500' },
    { label: 'Out of Order / Maint', n: oooRooms.size, color: 'bg-rose-600' },
  ];
  const open = (id: number) => router.push(`/reservations/${id}`);

  return (
    <section className="space-y-4">
      <PageHead title="Front Office Command Dashboard" sub="Live occupancy metrics, daily arrivals/departures, housekeeping readiness & room inventory.">
        {can('reservations.create') && <button onClick={() => openBooking()} className={btn.pri}>+ New Booking</button>}
        <Link href="/tape-chart" className={btn.sec}>Tape Chart</Link>
        <Link href="/reports" className={btn.dark}>Night Audit</Link>
      </PageHead>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">{kpis.map((k) => <KpiTile key={k.label} {...k} />)}</div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 bg-white border border-[#e2e8f0] rounded-xl p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between border-b border-[#e2e8f0] pb-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#0f172a]">Housekeeping Readiness</h2>
            <Link href="/housekeeping" className="text-[11px] text-[#1e3a8a] font-semibold hover:underline">Manage HK →</Link>
          </div>
          <div className="space-y-3">{hk.map((h) => {
            const pct = Math.round((100 * h.n) / rooms);
            return (
              <div key={h.label}>
                <div className="flex justify-between text-xs mb-1"><span className="font-medium text-slate-700">{h.label}</span><span className="font-mono font-bold text-[#0f172a]">{h.n} ({pct}%)</span></div>
                <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden"><div className={`${h.color} h-full rounded-full`} style={{ width: pct + '%' }} /></div>
              </div>);
          })}</div>
        </div>

        <div className="lg:col-span-8 bg-white border border-[#e2e8f0] rounded-xl p-4 shadow-sm">
          <div className="flex items-center justify-between border-b border-[#e2e8f0] pb-2 mb-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#0f172a]">Room Category Inventory & Live Availability</h2>
            <span className="text-[11px] font-mono text-slate-500">{tape.rooms.length} Physical Units</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse compact-table text-xs">
              <thead><tr className={thLight}><th>Room Category</th><th>Code</th><th className="text-right">Total</th><th className="text-right">Maint</th>
                <th className="text-right">Occupied/Due</th><th className="text-right">Available</th><th className="text-right">{bar?.code || 'BAR'} Tariff</th></tr></thead>
              <tbody className="divide-y divide-[#e2e8f0]">{grid.types.map((t: any) => {
                const c = grid.cells[t.id][bd];
                return (
                  <tr key={t.id} className="hover:bg-[#f8fafc]">
                    <td className="font-semibold text-[#0f172a]">{t.name}</td><td className="font-mono text-slate-500">{t.code}</td>
                    <td className="text-right font-mono">{c.total}</td><td className="text-right font-mono text-rose-600">{c.ooo}</td>
                    <td className="text-right font-mono">{c.booked}</td>
                    <td className={`text-right font-mono font-bold ${c.avail > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{c.avail}</td>
                    <td className="text-right font-mono">{bar ? rs(c.rates[bar.id]) : '–'}</td>
                  </tr>);
              })}</tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <DarkCard title="Arrivals Due Today" right={<Link href="/reservations?tab=arrivals" className="text-[11px] text-blue-300 hover:underline">View All</Link>}>
          <table className="w-full text-left border-collapse compact-table text-xs">
            <thead><tr className={thLight}><th>Conf #</th><th>Guest Name</th><th>Room</th><th>Arrival</th><th className="text-right">Action</th></tr></thead>
            <tbody className="divide-y divide-[#e2e8f0]">{arrivals.length ? arrivals.map((r: any) => (
              <tr key={r.id} className="hover:bg-[#f8fafc]">
                <td className="font-mono font-bold text-[#1e3a8a]">{r.res_no}</td>
                <td className="font-semibold text-[#0f172a]">{r.guest_name}</td>
                <td className="font-mono">{r.room_numbers || '—'} ({r.types})</td>
                <td className="font-mono">{r.arrival}</td>
                <td className="text-right"><button onClick={() => open(r.id)} className="px-2 py-0.5 rounded border border-[#e2e8f0] text-[11px]">Profile</button></td>
              </tr>)) : <Empty cols={5} text="No pending arrivals remaining." />}</tbody>
          </table>
        </DarkCard>

        <DarkCard title="In-House Guests & Departures" right={<Link href="/in-house" className="text-[11px] text-blue-300 hover:underline">In-House List</Link>}>
          <table className="w-full text-left border-collapse compact-table text-xs">
            <thead><tr className={thLight}><th>Room</th><th>Guest Name</th><th>Departure</th><th className="text-right">Stay Total</th><th className="text-right">Action</th></tr></thead>
            <tbody className="divide-y divide-[#e2e8f0]">{inHouse.length ? inHouse.slice(0, 12).map((r: any) => (
              <tr key={r.id} className="hover:bg-[#f8fafc]">
                <td className="font-mono font-bold text-[#1e3a8a]">{r.room_numbers || '—'}</td>
                <td className="font-semibold text-[#0f172a]">{r.guest_name}</td>
                <td className={`font-mono ${r.departure === bd ? 'text-amber-700 font-bold' : ''}`}>{r.departure}</td>
                <td className="text-right font-mono font-bold text-[#0f172a]">{rs(r.grand_total)}</td>
                <td className="text-right"><button onClick={() => open(r.id)} className="px-2.5 py-0.5 rounded bg-[#1e3a8a] hover:bg-blue-800 text-white text-[11px] font-semibold">Guest File</button></td>
              </tr>)) : <Empty cols={5} text="No active in-house guests." />}</tbody>
          </table>
          {inHouse.length > 12 && <div className="px-4 py-2 text-[11px] text-slate-500 border-t border-[#e2e8f0]">+ {inHouse.length - 12} more · <Link href="/in-house" className="text-[#1e3a8a] font-semibold hover:underline">see all</Link></div>}
        </DarkCard>
      </div>
    </section>
  );
}
