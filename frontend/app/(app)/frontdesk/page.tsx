'use client';
// Front Desk > Check-in / Check-out. Flat #0078D4 header with inset tabs (Arrivals / In-house / Departures / All reservations).
// Selected guest (details grouped Stay / Rate / Billing / Contact + folio card) sits on top, the list below.
import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { amt, fd, fdy, STATUS } from '@/lib/fmt';
import { toast } from '@/lib/toast';
import { Modal } from '@/components/Modal';
import { PostDialog } from '@/components/PostDialog';
import { useFolioData } from '@/components/FolioView';

const TABS = [['arrivals', 'Arrivals'], ['inhouse', 'In-house'], ['departures', 'Departures'], ['all', 'All reservations']] as const;
const HK: Record<string, [string, string]> = { clean: ['Clean', 'cl'], dirty: ['Dirty', 'di'], inspected: ['Inspected', 'ins'] };

function CheckInDialog({ pid, res, codes, onClose, onDone }: { pid: number; res: any; codes: any[]; onClose: () => void; onDone: (folioId: number) => void }) {
  const { can } = useSession();
  const [override, setOverride] = useState(false);
  const [more, setMore] = useState(false);
  const [code, setCode] = useState('906');
  const [amount, setAmount] = useState('');
  const [remark, setRemark] = useState('Advance at check-in');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const issues: any[] = res.checkin_issues;
  const blocks = issues.filter((i) => i.level === 'block');
  const needsOverride = issues.some((i) => i.level === 'override');
  const go = async () => {
    setBusy(true); setErr('');
    try {
      const body: any = { override };
      if (more && Number(amount) > 0) body.payment = { code, amount: Number(amount), remark };
      const r = await api(`/p/${pid}/reservations/${res.id}/checkin`, { method: 'POST', body });
      toast(`${res.guest_name} checked in`); onDone(r.folio_id);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Check in · ${res.res_no} · ${res.guest_name}`} onClose={onClose}
      foot={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" disabled={busy || blocks.length > 0 || (needsOverride && !override)} onClick={go}>Check in</button></>}>
      <div className="full stack">
        <div className="muted">{fdy(res.arrival)} → {fdy(res.departure)} · {res.nights} night{res.nights === 1 ? '' : 's'} · Room {res.lines.map((l: any) => l.room_number || '–').join(', ')} · estimate PKR {amt(res.grand_total)}</div>
        {issues.length === 0 && <div className="okbox">Ready: room assigned, clean and free.</div>}
        {issues.map((i, k) => <div key={k} className={'warn' + (i.level === 'block' ? ' bad' : '')}>{i.msg}</div>)}
        {needsOverride && (can('reservations.override')
          ? <label className="chk"><input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} /> Check in anyway (manager)</label>
          : <div className="muted">Ask housekeeping to clean the room, or a manager to check in anyway.</div>)}
        {can('folio.post') && <button type="button" className="btn sm" onClick={() => setMore(!more)} aria-expanded={more}>{more ? '▾' : '▸'} Deposit &amp; first postings</button>}
        {more && (
          <div className="form">
            <label>Code<select className="inp" value={code} onChange={(e) => setCode(e.target.value)}>
              {codes.filter((c) => c.active && (c.kind === 'payment' || ['102', '103', '108'].includes(c.code))).map((c) => <option key={c.code} value={c.code}>{c.code} {c.name}</option>)}
            </select></label>
            <label>Amount (PKR)<input className="inp" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label className="full">Remark<input className="inp" value={remark} onChange={(e) => setRemark(e.target.value)} /></label>
          </div>)}
        {err && <div className="err">{err}</div>}
      </div>
    </Modal>
  );
}

function CheckOutDialog({ pid, res, folio, onClose, onPay, onDone }: { pid: number; res: any; folio: any; onClose: () => void; onPay: () => void; onDone: () => void }) {
  const [early, setEarly] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const bal = folio?.totals.balance ?? 0;
  const isEarly = res.business_date < res.departure;
  const go = async () => {
    setBusy(true); setErr('');
    try { await api(`/p/${pid}/reservations/${res.id}/checkout`, { method: 'POST', body: { early } }); toast(`${res.guest_name} checked out`); onDone(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Check out · ${res.res_no} · ${res.guest_name}`} onClose={onClose}
      foot={<><button className="btn" onClick={onClose}>Cancel</button>
        {bal !== 0 && <button className="btn" onClick={onPay}>{bal > 0 ? 'Take payment' : 'Refund (999)'}</button>}
        <button className="btn pri" disabled={busy || bal !== 0 || (isEarly && !early)} onClick={go}>Check out</button></>}>
      <div className="full stack">
        <div className={'balbar ' + (bal > 0 ? 'due' : bal < 0 ? 'cr' : 'zero')}>
          {bal > 0 ? `Balance due PKR ${amt(bal)}. Take payment first.` : bal < 0 ? `Guest has a credit of PKR ${amt(-bal)}. Refund it with 999 first.` : 'Folio is settled. Balance zero.'}
        </div>
        {folio && <div className="muted">Charges {amt(folio.totals.charges)} · Payments {amt(folio.totals.payments)} · Folio {folio.folio_no}</div>}
        {isEarly && <label className="chk"><input type="checkbox" checked={early} onChange={(e) => setEarly(e.target.checked)} /> Early check-out: departure was {fdy(res.departure)}. Free the room from today.</label>}
        <div className="muted">After check-out the folio closes and the room becomes dirty.</div>
        {err && <div className="err">{err}</div>}
      </div>
    </Modal>
  );
}

function Detail({ id, reloadList }: { id: number; reloadList: () => void }) {
  const { pid, can } = useSession();
  const router = useRouter();
  const [res, setRes] = useState<any>(null);
  const [folio, setFolio] = useState<any>(null);
  const [dlg, setDlg] = useState<null | 'in' | 'out' | 'charge' | 'payment'>(null);
  const data = useFolioData(pid);
  const load = useCallback(async () => {
    try {
      const r = await api(`/p/${pid}/frontdesk/${id}`);
      setRes(r);
      setFolio(r.folio && can('folio.view') ? await api(`/p/${pid}/folios/${r.folio.id}`) : null);
    } catch (e: any) { toast(e.message); }
  }, [pid, id, can]);
  useEffect(() => { load(); }, [load]);
  if (!res) return <div className="card fd-sel"><div className="card-b muted">Loading…</div></div>;
  const after = () => { load(); reloadList(); };
  const openFolio = async () => {
    try { const r = await api(`/p/${pid}/reservations/${res.id}/folio`, { method: 'POST' }); router.push(`/folios/${r.folio_id}`); } catch (e: any) { toast(e.message); }
  };
  const setHk = async (roomId: number, hk: string) => {
    try { await api(`/p/${pid}/rooms/${roomId}/hk`, { method: 'PATCH', body: { hk_status: hk } }); toast('Room status saved'); after(); } catch (e: any) { toast(e.message); }
  };
  const s = STATUS[res.status];
  const l0 = res.lines[0] || {};
  const canIn = ['tentative', 'confirmed'].includes(res.status) && can('frontdesk.checkin');
  const canOut = res.status === 'in_house' && can('frontdesk.checkout');
  const bal = folio?.totals.balance ?? res.folio?.balance ?? 0;
  return (
    <div className="fd-sel">
      <section className="card">
        <div className="card-h">
          <span className="card-t">{res.res_no} · {res.guest_name} <span className={'st ' + s.cls}>{s.label}</span></span>
          <span className="row2">
            {canIn && <button className="btn sm pri" onClick={() => setDlg('in')}>Check in</button>}
            {folio && folio.status === 'open' && can('folio.post') && <><button className="btn sm" onClick={() => setDlg('charge')}>Post charges</button><button className="btn sm" onClick={() => setDlg('payment')}>Take payment</button></>}
            {res.folio ? <Link className="btn sm" href={`/folios/${res.folio.id}`}>Open folio</Link>
              : ['tentative', 'confirmed', 'in_house'].includes(res.status) && can('folio.post') && <button className="btn sm" onClick={openFolio}>Open folio (advance)</button>}
            {canOut && <button className="btn sm pri" onClick={() => setDlg('out')}>Check out</button>}
            {can('reservations.view') && <Link className="btn sm ghost" href={`/reservations/${res.id}`}>Edit booking</Link>}
          </span>
        </div>
        <div className="card-b fd-grid">
          <div><div className="gh">Stay</div><dl className="kv">
            <dt>Arrival</dt><dd>{fdy(res.arrival)}</dd><dt>Departure</dt><dd>{fdy(res.departure)} · {res.nights} n</dd>
            <dt>Rooms</dt><dd>{res.lines.map((l: any) => <div key={l.id}>{l.room_number || <i className="neg">not assigned</i>} · {l.type_code} · {l.adults}A{l.children ? ` ${l.children}C` : ''}</div>)}</dd>
            <dt>Room status</dt><dd className="row2">{res.room_status.length ? res.room_status.map((r: any) => (
              <span key={r.room_id} className="row2"><span className={'hk ' + HK[r.hk_status][1]}>{r.number} {HK[r.hk_status][0]}</span>
                {can('rooms.hk') && r.hk_status === 'dirty' && <button className="btn sm ghost" onClick={() => setHk(r.room_id, 'clean')}>Mark clean</button>}</span>)) : '–'}</dd>
          </dl></div>
          <div><div className="gh">Rate</div><dl className="kv">
            <dt>Plan</dt><dd>{l0.plan_code} · {l0.plan_name}</dd>
            <dt>Nightly</dt><dd>{(l0.nights || []).slice(0, 4).map((n: any) => amt(n.rate)).join(' · ')}{(l0.nights || []).length > 4 ? ' …' : ''}</dd>
            <dt>Policy</dt><dd>{l0.cancel_policy}</dd>
          </dl></div>
          <div><div className="gh">Billing</div><dl className="kv">
            <dt>Source</dt><dd>{res.source}</dd><dt>Company</dt><dd>{res.company || '–'}</dd>
            <dt>Folio</dt><dd>{res.folio ? `${res.folio.folio_no} · ${res.folio.status}` : 'Not opened'}</dd>
          </dl></div>
          <div><div className="gh">Contact</div><dl className="kv">
            <dt>Phone</dt><dd>{res.phone || '–'}</dd><dt>Email</dt><dd>{res.email || '–'}</dd><dt>Notes</dt><dd>{res.notes || '–'}</dd>
          </dl></div>
        </div>
      </section>
      <section className="card est">
        <div className="card-h"><span className="card-t">Estimate &amp; balance</span></div>
        <div className="card-b"><div className="tot">
          <div><span>Room</span><b>{amt(res.room_total)}</b></div>
          <div><span>Service charge</span><b>{amt(res.service_total)}</b></div>
          <div><span>Tax</span><b>{amt(res.tax_total)}</b></div>
          <div className="g"><span>Stay estimate</span><b>{amt(res.grand_total)}</b></div>
        </div>
          {folio && <div className={'balbar ' + (bal > 0 ? 'due' : bal < 0 ? 'cr' : 'zero')} style={{ marginTop: 8 }}>
            Posted {amt(folio.totals.charges)} · Paid {amt(folio.totals.payments)}<br /><b>{bal < 0 ? `Credit ${amt(-bal)}` : `Balance ${amt(bal)}`}</b></div>}
        </div>
      </section>
      {dlg === 'in' && <CheckInDialog pid={pid} res={res} codes={data.codes} onClose={() => setDlg(null)} onDone={() => { setDlg(null); after(); }} />}
      {dlg === 'out' && <CheckOutDialog pid={pid} res={res} folio={folio} onClose={() => setDlg(null)} onPay={() => setDlg('payment')} onDone={() => { setDlg(null); after(); }} />}
      {(dlg === 'charge' || dlg === 'payment') && folio && <PostDialog pid={pid} folio={folio} {...data} startTab={dlg} onClose={() => setDlg(null)} onDone={after} />}
    </div>
  );
}

function FrontDesk() {
  const { pid, property } = useSession();
  const router = useRouter();
  const sp = useSearchParams();
  const sel = Number(sp.get('res')) || 0;
  const [tab, setTab] = useState<string>(sp.get('tab') || 'arrivals');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [counts, setCounts] = useState<any>(null);
  const [ver, setVer] = useState(0);

  useEffect(() => {
    const t = setTimeout(() => {
      api(`/p/${pid}/frontdesk?${new URLSearchParams({ tab, ...(q ? { q } : {}) })}`).then(setRows).catch((e) => toast(e.message));
      api(`/p/${pid}/frontdesk/counts`).then(setCounts).catch(() => undefined);
    }, 150);
    return () => clearTimeout(t);
  }, [pid, tab, q, ver]);

  const choose = (id: number) => router.replace(`/frontdesk?tab=${tab}&res=${id}`, { scroll: false });
  const n = (k: string) => (counts ? counts[k] : '');
  const badge: Record<string, string> = {
    arrivals: counts ? `${n('arrivals_due')} due · ${n('arrived')} in` : '',
    inhouse: String(n('in_house')),
    departures: counts ? `${n('departures_due')} due · ${n('departed')} out` : '',
    all: '',
  };

  return (
    <>
      <div className="fd-head">
        <div><h1>Front Desk</h1><div className="sub">Check-in / Check-out · business date {fdy(property!.business_date)}</div></div>
        <span className="sp" />
        <input className="inp" placeholder="Search guest, res no., room, phone" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" style={{ width: 260 }} />
      </div>
      <div className="fd-tabs" role="tablist">
        {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); router.replace(`/frontdesk?tab=${k}${sel ? '&res=' + sel : ''}`, { scroll: false }); }}>
          {l}{badge[k] && <small>{badge[k]}</small>}</button>)}
      </div>

      {sel > 0 && <Detail key={sel + ':' + pid} id={sel} reloadList={() => setVer((v) => v + 1)} />}

      <div className="card" style={{ marginTop: 10 }}>
        <div style={{ overflow: 'auto', maxHeight: sel ? 'calc(100vh - 470px)' : 'calc(100vh - 210px)', minHeight: 220 }}>
          <table className="tbl">
            <thead><tr><th>Res no.</th><th>Guest</th><th>Status</th><th>Room</th><th>Arrival</th><th>Departure</th><th className="r">Nights</th><th>Source</th><th className="r">Balance</th></tr></thead>
            <tbody>
              {rows?.map((r) => (
                <tr key={r.id} className={'click' + (r.id === sel ? ' selrow' : '')} onClick={() => choose(r.id)}>
                  <td><b>{r.res_no}</b></td>
                  <td>{r.guest_name}{r.company && <div className="muted">{r.company}</div>}</td>
                  <td><span className={'st ' + STATUS[r.status].cls}>{STATUS[r.status].label}</span></td>
                  <td>{r.room_hk ? r.room_hk.split(', ').map((x: string) => { const [no, hk] = x.split(':'); return <span key={no} className={'hk ' + HK[hk][1]} title={HK[hk][0]}>{no}</span>; })
                    : null}{r.unassigned > 0 && <span className="muted"> {r.unassigned} to assign</span>}</td>
                  <td>{fd(r.arrival)}</td><td>{fd(r.departure)}</td><td className="r">{r.nights}</td><td>{r.source}</td>
                  <td className={'r' + (r.balance > 0 ? ' due-t' : '')}>{r.folio_id ? amt(r.balance) : '–'}</td>
                </tr>))}
              {rows && !rows.length && <tr><td colSpan={9} className="muted empty">Nothing in this list</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<div className="muted">Loading…</div>}><FrontDesk /></Suspense>;
}
