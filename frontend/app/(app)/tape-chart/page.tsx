'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { addDays, rs } from '@/lib/fmt';
import { onDataChanged, openBooking } from '@/lib/events';
import { toast } from '@/lib/toast';
import { PageHead, btn } from '@/components/ui';

const DAYS = 10;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const lbl = (iso: string) => `${Number(iso.slice(8))} ${MON[Number(iso.slice(5, 7)) - 1]}`;
const BAR: Record<string, string> = {
  in_house: 'bg-[#1e3a8a] text-white', confirmed: 'bg-emerald-600 text-white', tentative: 'bg-amber-500 text-white', checked_out: 'bg-slate-400 text-white',
};

/** Interactive tape chart: rooms × 10 days. Click a bar to open the guest file, a free cell to book. */
export default function TapeChart() {
  const { pid, property, can } = useSession();
  const router = useRouter();
  const bd = property!.business_date;
  const [from, setFrom] = useState(addDays(bd, -1));
  const [typeF, setTypeF] = useState(0);
  const [data, setData] = useState<{ grid: any; tape: any } | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => { setFrom(addDays(bd, -1)); setTypeF(0); }, [pid, bd]);
  const load = useCallback(async () => {
    try {
      const [grid, tape] = await Promise.all([api(`/p/${pid}/availability?from=${bd}&days=1`), api(`/p/${pid}/tape-chart?from=${from}&days=${DAYS}`)]);
      setData({ grid, tape }); setErr('');
    } catch (e: any) { setErr(e.message); }
  }, [pid, bd, from]);
  useEffect(() => { load(); return onDataChanged(load); }, [load]);

  if (err) return <div className="text-rose-700 text-xs">{err}</div>;
  if (!data) return <div className="text-slate-500 text-xs">Loading…</div>;
  const { grid, tape } = data;
  const days: string[] = tape.days;
  const bar = grid.plans.find((p: any) => p.code === 'BAR') || grid.plans[0];
  const types = grid.types.filter((t: any) => !typeF || t.id === typeF);
  const rooms = tape.rooms.filter((r: any) => !typeF || r.room_type_id === typeF);
  const oooToday = new Set(tape.blocks.filter((b: any) => b.start_date <= bd && bd < b.end_date).map((b: any) => b.room_id));
  const cols = { gridTemplateColumns: `185px repeat(${DAYS}, minmax(88px, 1fr))` };

  const book = (room: any, d: string) => {
    if (!can('reservations.create')) { toast('No access to create reservations', 'warn'); return; }
    if (d < bd) { toast('This date is before the business date', 'warn'); return; }
    openBooking({ prefill: { room_type_id: room.room_type_id, room_id: room.id, arrival: d, departure: addDays(d, 1), rate_plan_id: bar?.id } });
  };

  return (
    <section className="space-y-4">
      <PageHead title={`Interactive Tape Chart & ${DAYS}-Day Room Matrix`} sub="Click any guest bar to open their Profile & reservation file, or click any vacant cell to create a direct booking.">
        <div className="flex flex-wrap items-center gap-3 text-[11px]">
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-[#1e3a8a] inline-block" /> In-House</span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-emerald-600 inline-block" /> Confirmed</span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-amber-500 inline-block" /> Tentative</span>
          <span className="flex items-center gap-1.5"><span className="w-3 h-3 rounded bg-rose-600 inline-block" /> Maintenance</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setFrom(addDays(from, -DAYS))} className={btn.sec + ' px-2'} aria-label="Previous days">◀</button>
            <button onClick={() => setFrom(addDays(bd, -1))} className={btn.sec}>Today</button>
            <button onClick={() => setFrom(addDays(from, DAYS))} className={btn.sec + ' px-2'} aria-label="Next days">▶</button>
          </div>
          <select value={typeF} onChange={(e) => setTypeF(Number(e.target.value))} aria-label="Room category"
            className="border border-[#cbd5e1] rounded-lg px-2.5 py-1.5 text-xs bg-[#f8fafc] font-medium">
            <option value={0}>All Categories</option>{grid.types.map((t: any) => <option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}
          </select>
          {can('availability.edit') && <Link href="/rates" className={btn.dark}>Rates & Restrictions</Link>}
        </div>
      </PageHead>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">{types.map((t: any) => {
        const c = grid.cells[t.id][bd];
        return (
          <div key={t.id} className="bg-white border border-[#e2e8f0] rounded p-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] font-bold text-[#0f172a]">{t.name} <span className="font-mono text-slate-400">({t.code})</span></div>
              <div className="text-xs text-slate-500 mt-0.5">Standard Tariff: <strong className="font-mono text-[#1e3a8a]">{bar ? rs(c.rates[bar.id]) : '–'}</strong></div>
            </div>
            <div className="text-right">
              <div className={`text-lg font-bold font-mono ${c.avail > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{c.avail} <span className="text-xs font-normal text-slate-400">/ {c.total - c.ooo}</span></div>
              <div className="text-[10px] uppercase font-bold text-slate-500">Available Today</div>
            </div>
          </div>);
      })}</div>

      <div className="bg-white border border-[#e2e8f0] rounded-xl overflow-x-auto shadow-sm">
        <div className="min-w-[1060px]">
          <div className="grid bg-[#0f172a] text-white text-[11px] font-semibold uppercase border-b border-slate-800 sticky top-0" style={cols}>
            <div className="px-3 py-2 border-r border-slate-800 flex items-center justify-between"><span>Room / Category</span><span>HK</span></div>
            {days.map((d) => <div key={d} className={`px-2 py-2 text-center border-r border-slate-800 ${d === bd ? 'bg-[#1e3a8a] text-white' : ''}`}>{lbl(d)}{d === bd ? ' ★' : ''}</div>)}
          </div>
          {rooms.map((rm: any) => {
            const stays = tape.stays.filter((s: any) => s.room_id === rm.id);
            const blocks = tape.blocks.filter((b: any) => b.room_id === rm.id);
            const hk = oooToday.has(rm.id) ? 'MAINT' : rm.hk_status === 'dirty' ? 'DIRTY' : rm.hk_status === 'inspected' ? 'INSPECTED' : 'CLEAN';
            return (
              <div key={rm.id} className="grid border-b border-[#e2e8f0] hover:bg-[#f8fafc] items-center min-h-[36px]" style={cols}>
                <div className="px-3 py-1.5 border-r border-[#e2e8f0] flex items-center justify-between bg-white h-full">
                  <div><span className="font-mono font-bold text-[#0f172a]">{rm.number}</span> <span className="text-[10px] text-slate-500">{rm.type_code}</span></div>
                  <span className={`px-1.5 rounded text-[9px] font-bold ${hk === 'MAINT' ? 'bg-rose-100 text-rose-800' : hk === 'DIRTY' ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-700'}`}>{hk}</span>
                </div>
                {days.map((d, idx) => {
                  const isToday = d === bd;
                  const blk = blocks.find((b: any) => b.start_date <= d && d < b.end_date);
                  if (blk) return (
                    <div key={d} className="h-full px-1 py-1 border-r border-[#e2e8f0]" title={'Out of order · ' + blk.reason}>
                      <div className="bg-rose-600 text-white text-[10px] font-medium px-1.5 py-0.5 rounded-sm truncate">{blk.start_date === d || idx === 0 ? blk.reason || 'Maintenance' : 'Maintenance'}</div>
                    </div>);
                  const s = stays.find((x: any) => x.arrival <= d && d < x.departure);
                  if (s) {
                    const start = d === s.arrival || idx === 0;
                    const end = addDays(d, 1) === s.departure;
                    return (
                      <div key={d} className={`h-full py-1 ${start ? 'pl-1' : ''} ${end ? 'pr-1' : ''} border-r border-[#e2e8f0]/60 ${isToday ? 'bg-blue-50/40' : ''}`}>
                        <button onClick={() => router.push(`/reservations/${s.reservation_id}`)} title={`${s.res_no} · ${s.guest_name} · ${s.arrival} → ${s.departure} · ${s.plan_code}`}
                          className={`w-full text-left ${BAR[s.status] || 'bg-slate-400 text-white'} text-[10px] font-semibold px-1.5 py-0.5 ${start ? 'rounded-l' : ''} ${end ? 'rounded-r' : ''} truncate hover:opacity-90 block`}>
                          {start ? s.guest_name : ' '}
                        </button>
                      </div>);
                  }
                  return (
                    <div key={d} onClick={() => book(rm, d)} title={`Click to book Room ${rm.number} on ${d}`}
                      className={`h-full border-r border-[#e2e8f0] cursor-pointer hover:bg-emerald-50/80 flex items-center justify-center group ${isToday ? 'bg-blue-50/30' : ''}`}>
                      <span className="opacity-0 group-hover:opacity-100 text-[10px] font-bold text-emerald-700">+ Book</span>
                    </div>);
                })}
              </div>);
          })}
        </div>
      </div>

      {tape.unassigned.length > 0 && (
        <div className="bg-white border border-[#e2e8f0] rounded-xl p-3.5 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-wider text-[#0f172a] mb-2">Bookings without a room number in these dates ({tape.unassigned.length})</div>
          <div className="flex flex-wrap gap-1.5">{tape.unassigned.filter((x: any) => !typeF || x.room_type_id === typeF).map((x: any) => (
            <Fragment key={x.line_id}>
              <button onClick={() => router.push(`/reservations/${x.reservation_id}`)} className="px-2 py-1 rounded border border-[#e2e8f0] bg-[#f8fafc] hover:bg-slate-100 text-[11px]">
                <b className="font-mono text-[#1e3a8a]">{x.res_no}</b> · {x.guest_name} · {grid.types.find((t: any) => t.id === x.room_type_id)?.code} · {x.arrival.slice(5)} → {x.departure.slice(5)}
              </button>
            </Fragment>))}</div>
        </div>)}
    </section>
  );
}
