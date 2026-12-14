'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { addDays, diffDays, fdy, money, STATUS } from '@/lib/fmt';
import { toast } from '@/lib/toast';
import { Quote, QuoteBox } from './QuoteBox';
import { Modal } from './Modal';

interface Line { room_type_id: number; rate_plan_id: number; arrival: string; departure: string; adults: number; children: number; room_id: number | null }

export function BookingForm({ existing, prefill, reload }: { existing?: any; prefill?: Partial<Line>; reload?: () => void }) {
  const { pid, property, can } = useSession();
  const router = useRouter();
  const bd = property!.business_date;
  const [types, setTypes] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [sources, setSources] = useState<string[]>([]);
  const [g, setG] = useState({
    guest_name: existing?.guest_name || '', phone: existing?.phone || '', email: existing?.email || '',
    company: existing?.company || '', source: existing?.source || 'Direct', notes: existing?.notes || '',
  });
  const [status, setStatus] = useState(existing?.status === 'tentative' ? 'tentative' : 'confirmed');
  const [lines, setLines] = useState<Line[]>(existing
    ? existing.lines.filter((l: any) => l.status === 'active' || existing.status === 'cancelled' || existing.status === 'no_show').map((l: any) => ({
      room_type_id: l.room_type_id, rate_plan_id: l.rate_plan_id, arrival: l.arrival, departure: l.departure, adults: l.adults, children: l.children, room_id: l.room_id }))
    : []);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [override, setOverride] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [cancel, setCancel] = useState(false);

  const editable = !existing || (['tentative', 'confirmed', 'in_house'].includes(existing.status) && can('reservations.modify'));
  const inHouse = existing?.status === 'in_house';

  useEffect(() => {
    (async () => {
      const [t, p, s] = await Promise.all([api(`/p/${pid}/room-types`), api(`/p/${pid}/rate-plans`), api(`/p/${pid}/reservations/sources`)]);
      const tt = t.filter((x: any) => x.active), pp = p.filter((x: any) => x.active);
      setTypes(tt); setPlans(pp); setSources(s);
      if (!existing) setLines([{
        room_type_id: prefill?.room_type_id && tt.some((x: any) => x.id === prefill.room_type_id) ? prefill.room_type_id : tt[0]?.id,
        rate_plan_id: prefill?.rate_plan_id && pp.some((x: any) => x.id === prefill.rate_plan_id) ? prefill.rate_plan_id : pp[0]?.id,
        arrival: prefill?.arrival || bd, departure: prefill?.departure || addDays(prefill?.arrival || bd, 1),
        adults: 2, children: 0, room_id: prefill?.room_id || null,
      }]);
    })().catch((e) => setErr(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);

  const setLine = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => {
    if (j !== i) return l;
    const n = { ...l, ...patch };
    if (patch.arrival && n.departure <= n.arrival) n.departure = addDays(n.arrival, 1);
    if (patch.room_type_id) n.room_id = null;
    return n;
  }));
  const addLine = () => { const l = lines[lines.length - 1]; setLines([...lines, { ...l, room_id: null }]); };

  const hasOverride = !!quote?.issues.some((i) => i.level === 'override');
  const hasBlock = !!quote?.issues.some((i) => i.level === 'block');

  const save = async () => {
    setErr(''); setBusy(true);
    const body = { ...g, status, lines, override };
    try {
      const r = existing
        ? await api(`/p/${pid}/reservations/${existing.id}`, { method: 'PUT', body })
        : await api(`/p/${pid}/reservations`, { method: 'POST', body });
      toast(existing ? 'Reservation updated' : `Reservation ${r.res_no} saved`);
      if (existing && reload) reload(); else router.push(`/reservations/${r.id}`);
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };

  if (!lines.length && !err) return <div className="muted">Loading…</div>;
  return (
    <div className="book">
      <div className="stack" style={{ gap: 12 }}>
        <fieldset disabled={!editable} style={{ border: 0 }} className="stack">
          <div className="card">
            <div className="card-h"><span className="card-t">1 · Guest & channel</span></div>
            <div className="card-b form">
              <label>Guest name *<input className="inp" value={g.guest_name} onChange={(e) => setG({ ...g, guest_name: e.target.value })} placeholder="Full name" /></label>
              <label>Mobile<input className="inp" value={g.phone} onChange={(e) => setG({ ...g, phone: e.target.value })} placeholder="+92 3xx xxxxxxx" /></label>
              <label>Email<input className="inp" value={g.email} onChange={(e) => setG({ ...g, email: e.target.value })} /></label>
              <label>Company / account<input className="inp" value={g.company} onChange={(e) => setG({ ...g, company: e.target.value })} /></label>
              <label>Source<select className="inp" value={g.source} onChange={(e) => setG({ ...g, source: e.target.value })}>{sources.map((s) => <option key={s}>{s}</option>)}</select></label>
              <label>Status<select className="inp" value={existing && !['tentative', 'confirmed'].includes(existing.status) ? existing.status : status} disabled={inHouse} onChange={(e) => setStatus(e.target.value)}>
                {existing && !['tentative', 'confirmed'].includes(existing.status) && <option value={existing.status}>{STATUS[existing.status].label}</option>}<option value="confirmed">Confirmed</option><option value="tentative">Tentative</option></select></label>
              <label className="full">Special requests / notes<textarea className="inp" value={g.notes} onChange={(e) => setG({ ...g, notes: e.target.value })} /></label>
            </div>
          </div>

          <div className="card">
            <div className="card-h"><span className="card-t">2 · Stay, room & tariff</span>{editable && <button className="btn sm" onClick={addLine}>+ Add room</button>}</div>
            <div className="card-b lines">
              {lines.map((l, i) => (
                <div key={i} className="line">
                  <span className="no">Room {i + 1}</span>
                  {lines.length > 1 && editable && <button className="btn sm ghost rm" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={'Remove room ' + (i + 1)}>✕</button>}
                  <label>Arrival<input type="date" className="inp" value={l.arrival} disabled={inHouse} onChange={(e) => e.target.value && setLine(i, { arrival: e.target.value })} /></label>
                  <label>Departure<input type="date" className="inp" value={l.departure} min={addDays(l.arrival, 1)} onChange={(e) => e.target.value && setLine(i, { departure: e.target.value })} /></label>
                  <label>Nights<input className="inp" type="number" min={1} max={90} value={diffDays(l.arrival, l.departure)} onChange={(e) => Number(e.target.value) > 0 && setLine(i, { departure: addDays(l.arrival, Number(e.target.value)) })} /></label>
                  <label>Room type<select className="inp" value={l.room_type_id} onChange={(e) => setLine(i, { room_type_id: Number(e.target.value) })}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
                  <label>Rate plan<select className="inp" value={l.rate_plan_id} onChange={(e) => setLine(i, { rate_plan_id: Number(e.target.value) })}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
                  <label>Adults<input className="inp" type="number" min={1} max={6} value={l.adults} onChange={(e) => setLine(i, { adults: Number(e.target.value) })} /></label>
                  <label>Children<input className="inp" type="number" min={0} max={6} value={l.children} onChange={(e) => setLine(i, { children: Number(e.target.value) })} /></label>
                  <RoomPick pid={pid} line={l} reservationId={existing?.id} onChange={(room_id) => setLine(i, { room_id })} />
                  <div className="muted full" style={{ gridColumn: '1 / -1' }}>{plans.find((p) => p.id === l.rate_plan_id)?.cancel_policy}</div>
                </div>
              ))}
            </div>
          </div>
        </fieldset>

        {existing?.history && (
          <div className="card">
            <div className="card-h"><span className="card-t">History</span></div>
            <div className="card-b hist">{existing.history.map((h: any, i: number) => (
              <div key={i}><b>{h.action.replace('_', ' ')}</b> · {h.user_name || 'system'} · {new Date(h.at).toLocaleString()}
                {h.detail?.reason && <> · {h.detail.reason}</>}{h.detail?.fee !== undefined && <> · fee {money(h.detail.fee)}</>}
                {h.detail?.overridden?.length ? <div className="muted">Overridden: {h.detail.overridden.join('; ')}</div> : null}</div>))}</div>
          </div>
        )}
      </div>

      <div className="side">
        <div className="card">
          <div className="card-h"><span className="card-t">3 · Quote & confirm</span>{existing && <span className={'st ' + STATUS[existing.status].cls}>{STATUS[existing.status].label}</span>}</div>
          <div className="card-b stack">
            {existing && (existing.status === 'cancelled' || existing.status === 'no_show')
              ? <div className="warn bad">{STATUS[existing.status].label} · {existing.cancel_reason} · fee {money(existing.cancel_fee)}</div>
              : <QuoteBox pid={pid} lines={lines} reservationId={existing?.id} onQuote={setQuote} />}
            {existing && <div className="muted">Saved total: {money(existing.grand_total)}</div>}
            {editable && hasOverride && !hasBlock && (can('reservations.override')
              ? <label className="chk"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> Override (manager) and book anyway</label>
              : <div className="muted">Needs a Duty Manager to override.</div>)}
            {err && <div className="err">{err}</div>}
            {editable && <button className="btn pri" disabled={busy || !quote || hasBlock || (hasOverride && !override) || !g.guest_name.trim()} onClick={save}>
              {busy ? 'Saving…' : existing ? 'Save changes' : status === 'tentative' ? 'Save as tentative' : 'Confirm booking'}</button>}
            {existing && ['tentative', 'confirmed'].includes(existing.status) && can('reservations.cancel') &&
              <button className="btn" onClick={() => setCancel(true)}>Cancel / no-show…</button>}
            {existing && !editable && !['cancelled', 'no_show', 'checked_out'].includes(existing.status) && <div className="muted">You can view but not change this booking.</div>}
          </div>
        </div>
      </div>
      {cancel && <CancelModal pid={pid} res={existing} bd={bd} close={() => setCancel(false)} done={() => { setCancel(false); reload?.(); }} />}
    </div>
  );
}

/** Room select showing only rooms of the type that are free for the whole stay. */
function RoomPick({ pid, line, reservationId, onChange }: { pid: number; line: Line; reservationId?: number; onChange: (id: number | null) => void }) {
  const [rooms, setRooms] = useState<any[]>([]);
  useEffect(() => {
    const n = Math.min(62, Math.max(1, diffDays(line.arrival, line.departure)));
    let live = true;
    api(`/p/${pid}/tape-chart?from=${line.arrival}&days=${n}`).then((t) => {
      if (!live) return;
      setRooms(t.rooms.filter((r: any) => r.room_type_id === line.room_type_id).map((r: any) => ({
        ...r,
        busy: t.stays.some((s: any) => s.room_id === r.id && s.reservation_id !== reservationId) || t.blocks.some((b: any) => b.room_id === r.id),
      })));
    }).catch(() => setRooms([]));
    return () => { live = false; };
  }, [pid, line.arrival, line.departure, line.room_type_id, reservationId]);
  return (
    <label>Room no.<select className="inp" value={line.room_id || ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">Assign later</option>
      {rooms.map((r) => <option key={r.id} value={r.id} disabled={r.busy && r.id !== line.room_id}>{r.number} · {r.hk_status}{r.busy ? ' (taken)' : ''}</option>)}
    </select></label>
  );
}

function CancelModal({ pid, res, bd, close, done }: { pid: number; res: any; bd: string; close: () => void; done: () => void }) {
  const [type, setType] = useState('free');
  const [reason, setReason] = useState('');
  const [waive, setWaive] = useState(false);
  const [err, setErr] = useState('');
  const first = res.lines.filter((l: any) => l.status === 'active').reduce((s: number, l: any) => s + (l.nights?.[0]?.rate || 0), 0);
  const fee = type === 'free' || waive ? 0 : first;
  return (
    <Modal title={`Cancel ${res.res_no}`} onClose={close} foot={<>
      <button className="btn" onClick={close}>Keep booking</button>
      <button className="btn danger" onClick={async () => {
        try { await api(`/p/${pid}/reservations/${res.id}/cancel`, { method: 'POST', body: { type, reason, waive } }); toast(type === 'no_show' ? 'Marked no-show' : 'Reservation cancelled'); done(); }
        catch (e: any) { setErr(e.message); }
      }}>{type === 'no_show' ? 'Mark no-show' : 'Cancel booking'}</button></>}>
      <label>Type<select className="inp" value={type} onChange={(e) => setType(e.target.value)}>
        <option value="free">Free cancellation</option><option value="late">Late cancellation (1st night fee)</option>
        <option value="no_show" disabled={res.arrival > bd}>No-show (1st night fee)</option></select></label>
      <label>Fee<input className="inp" value={money(fee)} readOnly /></label>
      <label className="full">Reason *<input className="inp" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Guest changed travel plans" /></label>
      {type !== 'free' && <label className="chk full"><input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} /> Waive fee</label>}
      <div className="full muted">Arrival {fdy(res.arrival)} · policy: {res.lines[0]?.cancel_policy}</div>
      {err && <div className="err full">{err}</div>}
    </Modal>
  );
}
