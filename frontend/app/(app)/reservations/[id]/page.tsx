'use client';
import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { dmy, rs, ST_LABEL } from '@/lib/fmt';
import { toast } from '@/lib/toast';
import { dataChanged, onDataChanged, openBooking } from '@/lib/events';
import { confirmTentative } from '@/lib/actions';
import { Dialog, ErrBox, StatusPill, field, label, thLight } from '@/components/ui';

const MEAL: Record<string, string> = { RO: 'RO — Room Only', BB: 'BB — Bed & Breakfast', HB: 'HB — Half Board', FB: 'FB — Full Board' };
const ACTION: Record<string, string> = { create: 'Reservation created', modify: 'Reservation modified', cancel: 'Reservation cancelled', no_show: 'Marked no-show', room_move: 'Room assigned / moved' };

/** Guest profile & reservation file (same layout as the mockup's profile window). */
function Profile() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const { pid, property, can } = useSession();
  const [res, setRes] = useState<any>(null);
  const [plans, setPlans] = useState<any[]>([]);
  const [err, setErr] = useState('');
  const [cancel, setCancel] = useState(false);

  const load = useCallback(() => {
    Promise.all([api(`/p/${pid}/reservations/${id}`), api(`/p/${pid}/rate-plans`)])
      .then(([r, p]) => { setRes(r); setPlans(p); setErr(''); }).catch((e) => setErr(e.message));
  }, [pid, id]);
  useEffect(() => { load(); return onDataChanged(load); }, [load]);
  useEffect(() => {
    if (!res) return;
    if (sp.get('print')) { setTimeout(() => window.print(), 300); router.replace(`/reservations/${id}`); }
    if (sp.get('cancel')) { setCancel(true); router.replace(`/reservations/${id}`); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [res]);

  if (err) return <div className="text-rose-700 text-xs">{err} · <Link href="/reservations" className="underline">Back to list</Link></div>;
  if (!res) return <div className="text-slate-500 text-xs">Loading…</div>;

  const active = res.lines.filter((l: any) => l.status === 'active' || ['cancelled', 'no_show'].includes(res.status));
  const rooms = active.map((l: any) => l.room_number).filter(Boolean).join(', ');
  const plan = plans.find((p) => p.id === active[0]?.rate_plan_id);
  const editable = ['tentative', 'confirmed', 'in_house'].includes(res.status) && can('reservations.modify');
  const cancellable = ['tentative', 'confirmed'].includes(res.status) && can('reservations.cancel');
  const svc = Math.round((res.service_total || 0)), tax = Math.round(res.tax_total || 0);

  const box = (k: string, v: React.ReactNode, cls = '') => (
    <div className="bg-[#f8fafc] border border-[#e2e8f0] rounded p-2.5"><span className="text-[10px] font-bold uppercase text-slate-500 block">{k}</span><strong className={`text-[#0f172a] ${cls}`}>{v || '—'}</strong></div>);

  return (
    <section>
      <div className="bg-white border border-[#e2e8f0] rounded-xl shadow-sm overflow-hidden print:hidden">
        <div className="bg-[#0f172a] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="px-2.5 py-1 rounded bg-[#1e3a8a] border border-blue-400/40 font-mono font-bold text-sm text-white">RM {rooms || '—'}</span>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-base font-bold text-white">{res.guest_name}</h1>
                {res.vip && <span className="px-1.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-bold">{res.vip}</span>}
                <StatusPill status={res.status} />
              </div>
              <p className="text-[11px] text-slate-300 font-mono">Conf #{res.res_no} • {[...new Set(active.map((l: any) => l.type_name))].join(', ')} • {dmy(res.arrival)} → {dmy(res.departure)} ({res.nights} Night{res.nights === 1 ? '' : 's'})</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button onClick={() => window.print()} className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-white">Confirmation Slip</button>
            {editable && <button onClick={() => openBooking({ existing: res })} className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-xs font-medium text-white">Edit Reservation</button>}
            {res.status === 'tentative' && can('reservations.modify') && <button onClick={async () => {
              try { await confirmTentative(pid, res.id); toast(`${res.res_no} confirmed`, 'success'); dataChanged(); } catch (e: any) { toast(e.message, 'warn'); }
            }} className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold">✓ Confirm</button>}
            {cancellable && <button onClick={() => setCancel(true)} className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold">Cancel / No-Show</button>}
            <Link href="/reservations" className="ml-1 px-2 py-1 text-slate-300 hover:text-white font-bold text-sm" aria-label="Close">✕</Link>
          </div>
        </div>

        <div className="p-4 space-y-4 bg-[#f8fafc]">
          {['cancelled', 'no_show'].includes(res.status) && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded px-3.5 py-2 text-xs font-semibold">
              {ST_LABEL[res.status]} · {res.cancel_reason} · fee {rs(res.cancel_fee)} · {res.cancelled_at ? new Date(res.cancelled_at).toLocaleString() : ''}</div>)}

          <div className="bg-white border border-[#e2e8f0] rounded p-3.5">
            <div className="flex items-center justify-between border-b border-[#e2e8f0] pb-2 mb-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#0f172a]">1. Guest Profile & Stay Details</h2>
              <span className="text-[11px] text-slate-500">Booked {new Date(res.created_at).toLocaleDateString()} · Source {res.source}</span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              {box('ID / Passport #', res.id_no, 'font-mono')}
              {box('Phone / Contact', res.phone, 'font-mono')}
              {box('Company / Account', res.company)}
              {box('Tariff & Rate Code', plan ? `${plan.code} — ${plan.name}` : active[0]?.plan_code, 'font-mono text-[#1e3a8a]')}
              {box('Meal Plan', MEAL[plan?.meal_plan] || plan?.meal_plan)}
              {box('Special Requests', res.notes)}
            </div>
            <div className="mt-3 pt-2.5 border-t border-dashed border-[#e2e8f0] grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              {box('Email', res.email)}
              {box('Booking Source', res.source)}
              {box('Guests', `${active.reduce((s: number, l: any) => s + l.adults, 0)} Adults / ${active.reduce((s: number, l: any) => s + l.children, 0)} Child`, 'font-mono')}
              {box('Cancellation Policy', active[0]?.cancel_policy)}
            </div>
          </div>

          <div className="bg-white border border-[#e2e8f0] rounded p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e2e8f0] pb-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#1e3a8a]">2. Rooms & Night-by-Night Tariff</h2>
              <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                <span>Room: <b>{rs(res.room_total)}</b></span><span>SC: <b>{rs(svc)}</b></span><span>Tax: <b>{rs(tax)}</b></span>
                <span className="px-2 py-0.5 rounded bg-[#f8fafc] border border-[#e2e8f0]">Grand Total: <b className="text-[#1e3a8a]">{rs(res.grand_total)}</b></span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse compact-table text-xs">
                <thead><tr className={thLight}><th>Room</th><th>Category</th><th>Plan</th><th>Check-In</th><th>Check-Out</th><th className="text-right">Pax</th><th>Nightly Rates</th><th className="text-right">Room Total</th></tr></thead>
                <tbody className="divide-y divide-[#e2e8f0]">{res.lines.map((l: any) => (
                  <tr key={l.id} className={l.status !== 'active' ? 'text-slate-400' : ''}>
                    <td className="font-mono font-bold text-[#1e3a8a]">{l.room_number || 'Not assigned'}</td>
                    <td>{l.type_name} <span className="font-mono text-slate-400">({l.type_code})</span></td>
                    <td className="font-mono">{l.plan_code}</td>
                    <td className="font-mono">{l.arrival}</td><td className="font-mono">{l.departure}</td>
                    <td className="text-right font-mono">{l.adults}A/{l.children}C</td>
                    <td className="whitespace-normal"><div className="flex flex-wrap gap-1">{(l.nights || []).map((n: any) =>
                      <span key={n.day} className="px-1.5 rounded bg-slate-100 font-mono text-[10px]">{n.day.slice(5)} · {Math.round(n.rate).toLocaleString('en-US')}</span>)}</div></td>
                    <td className="text-right font-mono font-semibold">{rs(l.room_total)}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </div>

          <div className="bg-white border border-[#e2e8f0] rounded overflow-hidden">
            <div className="px-3.5 py-2 bg-[#0f172a] text-white flex items-center justify-between text-xs">
              <span className="font-bold uppercase tracking-wider">3. Reservation History & Audit Trail</span>
              <span className="font-mono text-[11px] text-blue-300">{res.history.length} Entries</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse compact-table text-xs">
                <thead><tr className={thLight}><th>Date / Time</th><th>Action</th><th>User</th><th>Detail</th></tr></thead>
                <tbody className="divide-y divide-[#e2e8f0]">{res.history.map((h: any, i: number) => (
                  <tr key={i}>
                    <td className="font-mono">{new Date(h.at).toLocaleString()}</td>
                    <td className="font-semibold">{ACTION[h.action] || h.action}</td>
                    <td>{h.user_name || 'System'}</td>
                    <td className="whitespace-normal text-slate-600">
                      {h.detail?.to && <>{h.detail.from.arrival} → {h.detail.from.departure} ({rs(h.detail.from.total)}) ⇒ {h.detail.to.arrival} → {h.detail.to.departure} ({rs(h.detail.to.total)}) </>}
                      {h.detail?.total !== undefined && !h.detail?.to && <>Total {rs(h.detail.total)} · {h.detail.status} </>}
                      {h.detail?.reason && <>Reason: {h.detail.reason} · fee {rs(h.detail.fee)}{h.detail.waived ? ' (waived)' : ''} </>}
                      {h.action === 'room_move' && <>Room line {h.detail?.line}: {h.detail?.to ? 'room assigned' : 'room removed'} </>}
                      {h.detail?.overridden?.length ? <span className="text-amber-700">Overridden: {h.detail.overridden.join('; ')}</span> : null}
                    </td>
                  </tr>))}</tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <Slip res={res} active={active} plan={plan} hotel={property!.name} />
      {cancel && <CancelDialog pid={pid} res={res} bd={property!.business_date} close={() => setCancel(false)} />}
    </section>
  );
}

/** Printed confirmation slip (only visible when printing). */
function Slip({ res, active, plan, hotel }: { res: any; active: any[]; plan: any; hotel: string }) {
  return (
    <div id="print-sheet" className="hidden print:block text-[12px] text-black p-8 font-sans">
      <div className="flex items-start justify-between border-b-2 border-black pb-3 mb-4">
        <div><div className="text-xl font-bold">{hotel}</div><div className="text-xs">Reservation Confirmation</div></div>
        <div className="text-right font-mono"><div className="text-lg font-bold">{res.res_no}</div><div>{ST_LABEL[res.status]}</div></div>
      </div>
      <table className="w-full mb-4"><tbody>
        {[['Guest', res.guest_name], ['ID / Passport', res.id_no], ['Phone', res.phone], ['Email', res.email], ['Company', res.company],
          ['Arrival', dmy(res.arrival) + ' (14:00)'], ['Departure', dmy(res.departure) + ' (12:00)'], ['Nights', res.nights],
          ['Rate plan', plan ? `${plan.code} — ${plan.name}` : ''], ['Special requests', res.notes]].map(([k, v]) =>
          <tr key={k as string}><td className="py-1 pr-4 font-semibold w-40">{k}</td><td className="py-1">{v || '—'}</td></tr>)}
      </tbody></table>
      <table className="w-full border border-black mb-4"><thead><tr className="border-b border-black"><th className="text-left p-1.5">Room</th><th className="text-left p-1.5">Category</th><th className="text-left p-1.5">Dates</th><th className="text-right p-1.5">Amount</th></tr></thead>
        <tbody>{active.map((l: any) => <tr key={l.id}><td className="p-1.5">{l.room_number || 'TBA'}</td><td className="p-1.5">{l.type_name}</td><td className="p-1.5">{l.arrival} → {l.departure}</td><td className="p-1.5 text-right">{rs(l.room_total)}</td></tr>)}</tbody></table>
      <div className="ml-auto w-72 space-y-1">
        <div className="flex justify-between"><span>Room charges</span><span>{rs(res.room_total)}</span></div>
        <div className="flex justify-between"><span>Service charge</span><span>{rs(res.service_total)}</span></div>
        <div className="flex justify-between"><span>Sales tax</span><span>{rs(res.tax_total)}</span></div>
        <div className="flex justify-between font-bold border-t border-black pt-1"><span>Total</span><span>{rs(res.grand_total)}</span></div>
      </div>
      <div className="mt-6 text-[11px]">Cancellation policy: {active[0]?.cancel_policy}</div>
    </div>
  );
}

function CancelDialog({ pid, res, bd, close }: { pid: number; res: any; bd: string; close: () => void }) {
  const [type, setType] = useState('free');
  const [reason, setReason] = useState('');
  const [waive, setWaive] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const first = res.lines.filter((l: any) => l.status === 'active').reduce((s: number, l: any) => s + (l.nights?.[0]?.rate || 0), 0);
  const fee = type === 'free' || waive ? 0 : first;
  const go = async () => {
    setBusy(true); setErr('');
    try {
      await api(`/p/${pid}/reservations/${res.id}/cancel`, { method: 'POST', body: { type, reason, waive } });
      toast(type === 'no_show' ? `${res.res_no} marked no-show` : `${res.res_no} cancelled`, 'success'); dataChanged(); close();
    } catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  return (
    <Dialog title={`Cancel Reservation ${res.res_no}`} onClose={close} width="max-w-lg">
      <div className="p-4 bg-[#f8fafc] space-y-3 text-xs">
        <div className="bg-white border border-[#e2e8f0] rounded-xl p-4 shadow-sm grid grid-cols-2 gap-3">
          <div className="col-span-2"><label className={label}>Cancellation Type *</label>
            <select className={field} value={type} onChange={(e) => setType(e.target.value)}>
              <option value="free">Free cancellation</option><option value="late">Late cancellation (1st night fee)</option>
              <option value="no_show" disabled={res.arrival > bd}>No-show (1st night fee){res.arrival > bd ? ' — only from arrival date' : ''}</option></select></div>
          <div><label className={label}>Fee</label><input className={field + ' font-mono font-bold'} value={rs(fee)} readOnly /></div>
          <div className="flex items-end">{type !== 'free' && <label className="flex items-center gap-2 font-semibold text-slate-700 h-9"><input type="checkbox" checked={waive} onChange={(e) => setWaive(e.target.checked)} /> Waive fee</label>}</div>
          <div className="col-span-2"><label className={label}>Reason *</label><input className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Guest changed travel plans" autoFocus /></div>
          <div className="col-span-2 text-[11px] text-slate-500">Arrival {dmy(res.arrival)} · Policy: {res.lines[0]?.cancel_policy}</div>
        </div>
        <ErrBox msg={err} />
        <div className="flex items-center justify-between">
          <button onClick={close} className="px-4 py-2 rounded-lg border border-[#cbd5e1] bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold">Keep Booking</button>
          <button onClick={go} disabled={busy || !reason.trim()} className="px-5 py-2 rounded-lg bg-rose-700 hover:bg-rose-600 text-white text-xs font-semibold disabled:opacity-40">{type === 'no_show' ? 'Mark No-Show' : 'Cancel Reservation'}</button>
        </div>
      </div>
    </Dialog>
  );
}

export default function Page() {
  return <Suspense fallback={<div className="text-slate-500 text-xs">Loading…</div>}><Profile /></Suspense>;
}
