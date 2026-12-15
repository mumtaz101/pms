'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { addDays, diffDays, dmy, rs } from '@/lib/fmt';
import { toast } from '@/lib/toast';
import { BookingPrefill, dataChanged } from '@/lib/events';
import { Dialog, ErrBox, btn, field, label } from './ui';

interface Line { room_type_id: number; rate_plan_id: number; arrival: string; departure: string; adults: number; children: number; room_id: number | null }
export interface Quote {
  currency: string; service_rate: number; tax_rate: number; lines: any[];
  room_total: number; service: number; tax: number; grand_total: number;
  issues: { level: 'block' | 'override'; msg: string }[]; ok: boolean;
}
const MEAL: Record<string, string> = { RO: 'RO — Room Only', BB: 'BB — Bed & Breakfast', HB: 'HB — Half Board', FB: 'FB — Full Board' };

/** Live price + checks from the server (night by night, service charge, tax). */
export function useQuote(pid: number, lines: Line[], reservationId?: number) {
  const [q, setQ] = useState<Quote | null>(null);
  const [err, setErr] = useState('');
  const key = JSON.stringify(lines);
  useEffect(() => {
    if (!lines.length || lines.some((l) => !l.room_type_id || !l.rate_plan_id)) return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await api<Quote>(`/p/${pid}/reservations/quote`, { method: 'POST', body: { lines, reservation_id: reservationId } });
        if (live) { setQ(r); setErr(''); }
      } catch (e: any) { if (live) { setQ(null); setErr(e.message); } }
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, key, reservationId]);
  return { q, err };
}

/** New / edit reservation wizard (2 steps), opened from anywhere with openBooking(). */
export function BookingDialog() {
  const [open, setOpen] = useState<{ prefill?: BookingPrefill; existing?: any; n: number } | null>(null);
  useEffect(() => {
    const h = (e: Event) => setOpen({ ...(e as CustomEvent).detail, n: Date.now() });
    window.addEventListener('pms-booking', h);
    return () => window.removeEventListener('pms-booking', h);
  }, []);
  if (!open) return null;
  return <Wizard key={open.n} prefill={open.prefill} existing={open.existing} close={() => setOpen(null)} />;
}

function Wizard({ prefill, existing, close }: { prefill?: BookingPrefill; existing?: any; close: () => void }) {
  const { pid, property, can } = useSession();
  const router = useRouter();
  const bd = property!.business_date;
  const [step, setStep] = useState(1);
  const [types, setTypes] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [g, setG] = useState({
    guest_name: existing?.guest_name || '', phone: existing?.phone || '', email: existing?.email || '', company: existing?.company || '',
    source: existing?.source || 'Direct', notes: existing?.notes || '', id_no: existing?.id_no || '', vip: existing?.vip || '',
  });
  const [status, setStatus] = useState(existing?.status === 'tentative' ? 'tentative' : 'confirmed');
  const [lines, setLines] = useState<Line[]>(existing
    ? existing.lines.filter((l: any) => l.status === 'active').map((l: any) => ({
      room_type_id: l.room_type_id, rate_plan_id: l.rate_plan_id, arrival: l.arrival, departure: l.departure, adults: l.adults, children: l.children, room_id: l.room_id }))
    : []);
  const [override, setOverride] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const inHouse = existing?.status === 'in_house';
  const { q, err: qErr } = useQuote(pid, lines, existing?.id);

  useEffect(() => {
    (async () => {
      const [t, p, s] = await Promise.all([api(`/p/${pid}/room-types`), api(`/p/${pid}/rate-plans`), api(`/p/${pid}/reservations/sources`)]);
      const tt = t.filter((x: any) => x.active), pp = p.filter((x: any) => x.active);
      setTypes(tt); setPlans(pp); setSources(s);
      if (!existing) {
        const arr = prefill?.arrival || bd;
        setLines([{
          room_type_id: prefill?.room_type_id && tt.some((x: any) => x.id === prefill.room_type_id) ? prefill.room_type_id : tt[0]?.id,
          rate_plan_id: prefill?.rate_plan_id && pp.some((x: any) => x.id === prefill.rate_plan_id) ? prefill.rate_plan_id : pp[0]?.id,
          arrival: arr, departure: prefill?.departure || addDays(arr, 1), adults: 2, children: 0, room_id: prefill?.room_id || null,
        }]);
      }
    })().catch((e) => setErr(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);

  const setLine = (i: number, patch: Partial<Line>) => setLines((ls) => ls.map((l, j) => {
    if (j !== i) return l;
    const n = { ...l, ...patch };
    if (patch.arrival && n.departure <= n.arrival) n.departure = addDays(n.arrival, 1);
    if (patch.room_type_id) n.room_id = null;
    return n;
  }));

  const hasOverride = !!q?.issues.some((i) => i.level === 'override');
  const hasBlock = !!q?.issues.some((i) => i.level === 'block');
  const l0 = lines[0];
  const nights = l0 ? diffDays(l0.arrival, l0.departure) : 0;
  const plan0 = plans.find((p) => p.id === l0?.rate_plan_id);
  const step1ok = g.guest_name.trim() && lines.every((l) => l.departure > l.arrival);

  const save = async () => {
    setErr(''); setBusy(true);
    const body = { ...g, status, lines, override };
    try {
      const r = existing
        ? await api(`/p/${pid}/reservations/${existing.id}`, { method: 'PUT', body })
        : await api(`/p/${pid}/reservations`, { method: 'POST', body });
      toast(existing ? `Reservation ${r.res_no} updated` : `Reservation ${r.res_no} saved`, 'success');
      dataChanged(); close();
      if (!existing) router.push(`/reservations/${r.id}`);
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  const pill = (n: number, text: string) => (
    <button type="button" onClick={() => (n === 1 || step1ok) && setStep(n)}
      className={`px-2.5 py-1 rounded transition ${step === n ? 'font-semibold bg-[#1e3a8a] text-white' : 'font-medium text-slate-400 hover:text-white'}`}>{text}</button>);

  return (
    <Dialog onClose={close}
      title={<span className="flex items-center gap-3">{existing ? `Edit Reservation ${existing.res_no}` : 'New Reservation Entry'}
        <span className="flex items-center gap-1 text-[11px] normal-case tracking-normal">{pill(1, '1. Guest & Room')}{pill(2, '2. Tariff & Confirm')}</span></span>}
      head={<span className="font-mono text-[11px] px-2.5 py-0.5 rounded bg-slate-800 text-emerald-300 border border-slate-700">
        {nights} Night{nights === 1 ? '' : 's'}{q ? ` • Est. Stay Total: ${rs(q.grand_total)}` : ''}</span>}>
      <form onSubmit={(e) => { e.preventDefault(); if (step === 1) { if (step1ok) setStep(2); } else save(); }} className="p-4 bg-[#f8fafc] space-y-3.5 text-xs">
        {!l0 ? <div className="text-slate-500">Loading…</div> : step === 1 ? (
          <div className="bg-white border border-[#e2e8f0] rounded-xl p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between border-b border-[#e2e8f0] pb-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#1e3a8a]">Step 1 of 2 — Guest Profile, Dates & Room Assignment</h4>
              <span className="text-[11px] text-slate-500">* Required fields</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-6"><label className={label}>Guest Full Name *</label>
                <input className={field} required autoFocus value={g.guest_name} onChange={(e) => setG({ ...g, guest_name: e.target.value })} placeholder="e.g., Hassan Raza" /></div>
              <div className="sm:col-span-4"><label className={label}>Reservation Status *</label>
                <select className={field + ' font-semibold'} value={inHouse ? 'in_house' : status} disabled={inHouse} onChange={(e) => setStatus(e.target.value)}>
                  {inHouse && <option value="in_house">IN-HOUSE</option>}<option value="confirmed">CONFIRMED</option><option value="tentative">TENTATIVE</option></select></div>
              <div className="sm:col-span-2"><label className={label}>VIP Tier</label>
                <select className={field} value={g.vip} onChange={(e) => setG({ ...g, vip: e.target.value })}><option value="">None</option><option>VIP-1</option><option>VIP-2</option><option>VIP-3</option></select></div>

              <div className="sm:col-span-4"><label className={label}>CNIC / Passport #</label>
                <input className={field + ' font-mono'} value={g.id_no} onChange={(e) => setG({ ...g, id_no: e.target.value })} placeholder="42101-1234567-1" /></div>
              <div className="sm:col-span-4"><label className={label}>Mobile / Contact #</label>
                <input className={field + ' font-mono'} value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} placeholder="+92 300 0000000" /></div>
              <div className="sm:col-span-4"><label className={label}>Company / Account</label>
                <input className={field} value={g.company} onChange={(e) => setG({ ...g, company: e.target.value })} placeholder="Individual guest" /></div>
            </div>
            {lines.map((l, i) => <RoomRow key={i} i={i} l={l} types={types} pid={pid} inHouse={inHouse} existingId={existing?.id} many={lines.length > 1}
              set={(p) => setLine(i, p)} remove={() => setLines(lines.filter((_, j) => j !== i))} plans={plans} />)}
            {!inHouse && lines.length < 20 && (
              <button type="button" onClick={() => setLines([...lines, { ...lines[lines.length - 1], room_id: null }])}
                className="text-[11px] text-[#1e3a8a] font-semibold hover:underline">+ Add another room to this reservation</button>)}
          </div>
        ) : (
          <div className="bg-white border border-[#e2e8f0] rounded-xl p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between border-b border-[#e2e8f0] pb-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#1e3a8a]">Step 2 of 2 — Tariff, Meal Plan & Confirmation</h4>
              <span className="text-[11px] text-slate-500">{g.guest_name} · {lines.length} room{lines.length > 1 ? 's' : ''}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-3"><label className={label}>Rate Plan *</label>
                <select className={field + ' font-semibold'} value={l0.rate_plan_id} onChange={(e) => setLine(0, { rate_plan_id: Number(e.target.value) })}>
                  {plans.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}</select></div>
              <div className="sm:col-span-4"><label className={label}>Meal Plan Package</label>
                <input className={field} value={MEAL[plan0?.meal_plan] || plan0?.meal_plan || ''} readOnly disabled /></div>
              <div className="sm:col-span-3"><label className={label}>Booking Source</label>
                <select className={field} value={g.source} onChange={(e) => setG({ ...g, source: e.target.value })}>{sources.map((s) => <option key={s}>{s}</option>)}</select></div>
              <div className="sm:col-span-1"><label className={label}>Adults</label>
                <input type="number" min={1} max={6} className={field + ' font-mono text-center px-1'} value={l0.adults} onChange={(e) => setLine(0, { adults: Number(e.target.value) })} /></div>
              <div className="sm:col-span-1"><label className={label}>Child</label>
                <input type="number" min={0} max={6} className={field + ' font-mono text-center px-1'} value={l0.children} onChange={(e) => setLine(0, { children: Number(e.target.value) })} /></div>
              <div className="sm:col-span-4"><label className={label}>Email</label>
                <input type="email" className={field} value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} placeholder="guest@email.com" /></div>
              <div className="sm:col-span-8"><label className={label}>Special Requests & Front Desk Remarks</label>
                <input className={field} value={g.notes} onChange={(e) => setG({ ...g, notes: e.target.value })} placeholder="High floor, airport pickup, extra pillows, late check-in..." /></div>
            </div>
            <div className="pt-2.5 border-t border-dashed border-[#e2e8f0]"><QuotePanel q={q} err={qErr} /></div>
            {plan0 && <div className="text-[11px] text-slate-500">Cancellation policy: <b className="text-slate-700">{plan0.cancel_policy}</b>{!plan0.refundable && ' · non-refundable'}</div>}
            {hasOverride && !hasBlock && (can('reservations.override')
              ? <label className="flex items-center gap-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> Override restrictions (Duty Manager) and book anyway</label>
              : <div className="text-[11px] text-amber-800">A Duty Manager must override these warnings.</div>)}
          </div>
        )}
        <ErrBox msg={err} />
        <div className="flex items-center justify-between gap-3 pt-1">
          <button type="button" onClick={close} className="px-4 py-2 rounded-lg border border-[#cbd5e1] bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold">Cancel</button>
          <div className="flex items-center gap-2">
            {step === 2 && <button type="button" onClick={() => setStep(1)} className="px-4 py-2 rounded-lg border border-[#cbd5e1] bg-white hover:bg-slate-50 text-[#0f172a] text-xs font-semibold">← Previous</button>}
            {step === 1
              ? <button type="submit" disabled={!step1ok} className="px-5 py-2 rounded-lg bg-[#1e3a8a] hover:bg-blue-800 text-white text-xs font-semibold disabled:opacity-40">Next Step →</button>
              : <button type="submit" disabled={busy || !q || hasBlock || (hasOverride && !override)} className="px-5 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold disabled:opacity-40">
                {busy ? 'Saving…' : existing ? '✓ Save Changes' : '✓ Save Reservation'}</button>}
          </div>
        </div>
      </form>
    </Dialog>
  );
}

function RoomRow({ i, l, types, plans, pid, inHouse, existingId, many, set, remove }: {
  i: number; l: Line; types: any[]; plans: any[]; pid: number; inHouse: boolean; existingId?: number; many: boolean; set: (p: Partial<Line>) => void; remove: () => void;
}) {
  const [rooms, setRooms] = useState<any[]>([]);
  useEffect(() => {
    if (!(l.departure > l.arrival)) return;
    const n = Math.min(62, Math.max(1, diffDays(l.arrival, l.departure)));
    let live = true;
    api(`/p/${pid}/tape-chart?from=${l.arrival}&days=${n}`).then((t) => {
      if (live) setRooms(t.rooms.filter((r: any) => r.room_type_id === l.room_type_id).map((r: any) => ({
        ...r, busy: t.stays.some((s: any) => s.room_id === r.id && s.reservation_id !== existingId) || t.blocks.some((b: any) => b.room_id === r.id),
      })));
    }).catch(() => setRooms([]));
    return () => { live = false; };
  }, [pid, l.arrival, l.departure, l.room_type_id, existingId]);
  return (
    <div className={`grid grid-cols-1 sm:grid-cols-12 gap-3 ${i > 0 ? 'pt-3 border-t border-dashed border-[#e2e8f0]' : ''}`}>
      {many && <div className="sm:col-span-12 flex items-center justify-between -mb-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Room {i + 1}</span>
        {!inHouse && <button type="button" onClick={remove} className="text-[11px] text-rose-700 font-semibold hover:underline">Remove</button>}</div>}
      <div className="sm:col-span-3"><label className={label}>Check-In Date *</label>
        <input type="date" required className={field + ' font-mono px-2.5'} value={l.arrival} disabled={inHouse} onChange={(e) => e.target.value && set({ arrival: e.target.value })} /></div>
      <div className="sm:col-span-3"><label className={label}>Check-Out Date *</label>
        <input type="date" required className={field + ' font-mono px-2.5'} value={l.departure} min={addDays(l.arrival, 1)} onChange={(e) => e.target.value && set({ departure: e.target.value })} /></div>
      <div className="sm:col-span-3"><label className={label}>Room Category *</label>
        <select className={field + ' font-medium px-2.5'} value={l.room_type_id} onChange={(e) => set({ room_type_id: Number(e.target.value) })}>
          {types.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.code})</option>)}</select></div>
      <div className="sm:col-span-3"><label className={label}>Assign Room #</label>
        <select className={field + ' font-mono font-bold px-2.5'} value={l.room_id || ''} onChange={(e) => set({ room_id: e.target.value ? Number(e.target.value) : null })}>
          <option value="">Assign later</option>
          {rooms.map((r) => <option key={r.id} value={r.id} disabled={r.busy && r.id !== l.room_id}>Room {r.number} ({r.hk_status.toUpperCase()}){r.busy ? ' — taken' : ''}</option>)}
        </select></div>
      {i > 0 && <>
        <div className="sm:col-span-6"><label className={label}>Rate Plan *</label>
          <select className={field} value={l.rate_plan_id} onChange={(e) => set({ rate_plan_id: Number(e.target.value) })}>{plans.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}</select></div>
        <div className="sm:col-span-3"><label className={label}>Adults</label>
          <input type="number" min={1} max={6} className={field + ' font-mono text-center'} value={l.adults} onChange={(e) => set({ adults: Number(e.target.value) })} /></div>
        <div className="sm:col-span-3"><label className={label}>Child</label>
          <input type="number" min={0} max={6} className={field + ' font-mono text-center'} value={l.children} onChange={(e) => set({ children: Number(e.target.value) })} /></div>
      </>}
      <div className="sm:col-span-12 text-[11px] text-slate-500 -mt-1">{dmy(l.arrival)} → {dmy(l.departure)} · {Math.max(0, diffDays(l.arrival, l.departure))} night(s)</div>
    </div>
  );
}

/** Night-by-night tariff, service charge, tax and warnings from the quote. */
export function QuotePanel({ q, err }: { q: Quote | null; err?: string }) {
  if (err) return <ErrBox msg={err} />;
  if (!q) return <div className="text-slate-500 text-xs">Pricing…</div>;
  return (
    <div className="space-y-2.5">
      {q.lines.map((l, i) => (
        <div key={i}>
          <div className="text-[11px] font-semibold text-slate-700 mb-1">Room {i + 1}: {l.room_type.name} · {l.rate_plan.code}{l.room_number ? ` · Room ${l.room_number}` : ''} · {l.nights.length} night{l.nights.length > 1 ? 's' : ''}</div>
          <div className="flex flex-wrap gap-1">{l.nights.map((n: any) =>
            <span key={n.day} className="px-1.5 py-0.5 rounded bg-slate-100 font-mono text-[10px] text-slate-700" title={n.day}>{n.day.slice(5)} · {Math.round(n.rate).toLocaleString('en-US')}</span>)}</div>
        </div>))}
      <div className="grid grid-cols-4 gap-2 bg-slate-900 text-white rounded-lg px-3 py-2 font-mono">
        <div><span className="text-[9px] font-sans uppercase text-slate-400 block">Room Charges</span><strong className="text-xs text-slate-100">{rs(q.room_total)}</strong></div>
        <div><span className="text-[9px] font-sans uppercase text-slate-400 block">Service {Math.round(q.service_rate * 100)}%</span><strong className="text-xs text-blue-300">{rs(q.service)}</strong></div>
        <div><span className="text-[9px] font-sans uppercase text-slate-400 block">Sales Tax {Math.round(q.tax_rate * 100)}%</span><strong className="text-xs text-blue-300">{rs(q.tax)}</strong></div>
        <div className="text-right"><span className="text-[9px] font-sans uppercase text-slate-400 block">Grand Total</span><strong className="text-xs text-amber-300">{rs(q.grand_total)}</strong></div>
      </div>
      {q.issues.map((i, n) => (
        <div key={n} className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold border ${i.level === 'block' ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
          {i.level === 'block' ? '⛔ ' : '⚠ '}{i.msg}</div>))}
    </div>
  );
}
