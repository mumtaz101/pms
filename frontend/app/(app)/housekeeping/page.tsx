'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { onDataChanged } from '@/lib/events';
import { toast } from '@/lib/toast';
import { Empty, thDark } from '@/components/ui';

/** Housekeeping room status board, linked with today's occupancy and out-of-order blocks. */
export default function Housekeeping() {
  const { pid, property, can } = useSession();
  const bd = property!.business_date;
  const edit = can('setup.edit');
  const [tape, setTape] = useState<any>(null);
  const [rooms, setRooms] = useState<any[]>([]);
  const [f, setF] = useState('all');
  const [err, setErr] = useState('');
  const load = useCallback(async () => {
    try {
      const [t, r] = await Promise.all([api(`/p/${pid}/tape-chart?from=${bd}&days=1`), api<any[]>(`/p/${pid}/rooms`)]);
      setTape(t); setRooms(r); setErr('');
    } catch (e: any) { setErr(e.message); }
  }, [pid, bd]);
  useEffect(() => { load(); return onDataChanged(load); }, [load]);

  const setHk = async (room: any, hk: string) => {
    try {
      await api(`/p/${pid}/rooms/${room.id}`, { method: 'PUT', body: { room_type_id: room.room_type_id, number: room.number, floor: room.floor, hk_status: hk, active: room.active } });
      toast(`Room ${room.number} marked ${hk.toUpperCase()}`, 'success'); load();
    } catch (e: any) { toast(e.message, 'warn'); }
  };

  if (err) return <div className="text-rose-700 text-xs">{err}</div>;
  if (!tape) return <div className="text-slate-500 text-xs">Loading…</div>;
  const ooo = new Set(tape.blocks.map((b: any) => b.room_id));
  const all = rooms.filter((r) => r.active).map((r) => {
    const stay = tape.stays.find((s: any) => s.room_id === r.id && s.arrival <= bd && bd < s.departure && s.status === 'in_house');
    const next = tape.stays.find((s: any) => s.room_id === r.id && s.arrival === bd && s.status !== 'in_house');
    const hk = ooo.has(r.id) ? 'maint' : r.hk_status;
    return { ...r, stay, next, hk };
  });
  const list = all.filter((r) => f === 'all' || r.hk === f);
  const dirty = all.filter((r) => r.hk === 'dirty');
  const pill: Record<string, string> = { clean: 'bg-emerald-50 text-emerald-700 border-emerald-200', inspected: 'bg-blue-50 text-[#1e3a8a] border-blue-200', dirty: 'bg-amber-50 text-amber-800 border-amber-200', maint: 'bg-rose-50 text-rose-700 border-rose-200' };

  return (
    <section className="space-y-4">
      <div className="bg-white border border-[#e2e8f0] rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div>
          <h1 className="text-sm font-bold text-[#0f172a] uppercase tracking-wide">Housekeeping Room Status & Attendant Board</h1>
          <p className="text-[11px] text-slate-500">Live room readiness (Clean, Dirty, Inspected, Maintenance/OOO) synced with Front Desk occupancy.</p>
        </div>
        <div className="flex items-center gap-2">
          <select value={f} onChange={(e) => setF(e.target.value)} className="border border-[#cbd5e1] rounded-lg px-2.5 py-1.5 text-xs bg-[#f8fafc] font-medium" aria-label="Status filter">
            <option value="all">All Room Statuses</option><option value="clean">Clean</option><option value="inspected">Inspected</option><option value="dirty">Dirty</option><option value="maint">Maintenance / OOO</option>
          </select>
          {edit && <button disabled={!dirty.length} onClick={async () => { for (const r of dirty) await setHk(r, 'clean'); }}
            className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold disabled:opacity-40">✓ Mark All Dirty Clean</button>}
        </div>
      </div>
      <div className="bg-white border border-[#e2e8f0] rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse compact-table text-xs">
            <thead><tr className={thDark}><th>Room #</th><th>Floor</th><th>Category</th><th>HK Status</th><th>Front Office Occupancy</th><th>Current Guest / Arrival Today</th><th className="text-right">Quick HK Status Update</th></tr></thead>
            <tbody className="divide-y divide-[#e2e8f0]">{list.length ? list.map((r) => (
              <tr key={r.id} className="hover:bg-[#f8fafc]">
                <td className="font-mono font-bold text-[#0f172a]">{r.number}</td>
                <td className="font-mono text-slate-500">Floor {r.floor}</td>
                <td>{r.type_name} ({r.type_code})</td>
                <td><span className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${pill[r.hk]}`}>{r.hk === 'maint' ? 'MAINT' : r.hk}</span></td>
                <td className="font-mono font-semibold">{r.hk === 'maint' ? 'OUT OF ORDER' : r.stay ? 'OCCUPIED' : 'VACANT'}</td>
                <td>{r.stay ? `${r.stay.guest_name} (IN-HOUSE)` : r.next ? `${r.next.guest_name} (ARRIVING)` : <span className="text-slate-400">Available</span>}</td>
                <td className="text-right">
                  <select value={r.hk_status} disabled={!edit || r.hk === 'maint'} onChange={(e) => setHk(r, e.target.value)} title={!edit ? 'No access' : r.hk === 'maint' ? 'Room is out of order (change on Rates & Restrictions)' : ''}
                    className="border border-[#cbd5e1] rounded-md px-2 py-1 text-xs bg-white w-40 disabled:bg-slate-50">
                    <option value="clean">Clean</option><option value="inspected">Inspected</option><option value="dirty">Dirty</option>
                  </select>
                </td>
              </tr>)) : <Empty cols={7} text="No rooms with this status." />}</tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
