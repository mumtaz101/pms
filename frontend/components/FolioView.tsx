'use client';
// Folio: charges left (debit), payments right (credit), balance, Post charges / Take payment, print.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { amt, fdy } from '@/lib/fmt';
import { toast } from '@/lib/toast';
import { Code, PostDialog } from '@/components/PostDialog';

export function useFolioData(pid: number) {
  const [codes, setCodes] = useState<Code[]>([]);
  const [outlets, setOutlets] = useState<any[]>([]);
  const [reasons, setReasons] = useState<string[]>([]);
  useEffect(() => {
    Promise.all([api(`/p/${pid}/charge-codes`), api(`/p/${pid}/outlets`), api(`/p/${pid}/folio-reasons`)])
      .then(([c, o, r]) => { setCodes(c); setOutlets(o); setReasons(r); }).catch((e) => toast(e.message));
  }, [pid]);
  return { codes, outlets, reasons };
}

function Row({ l, side }: { l: any; side: 'd' | 'c' }) {
  const v = side === 'd' ? l.debit : l.credit;
  const kid = !!l.parent_id;
  const rv = ['rev', 'rev_child', 'refund'].includes(l.line_type);
  return (
    <tr className={kid ? 'kid' : ''}>
      <td><span className={'chip ' + (rv ? 'c-rev' : side === 'c' ? 'c-pay' : 'c-ch')}>{l.code}</span></td>
      <td>{l.description}
        {(l.outlet || l.remark || l.reason) && <div className="muted">{[l.outlet, l.reason, l.remark].filter(Boolean).join(' · ')}</div>}
        {!kid && <div className="muted">{fdy(l.business_date)} · {l.user_name || 'System'}{l.approved_by_name ? ' · approved by ' + l.approved_by_name : ''}</div>}
      </td>
      <td className={'r' + (v < 0 ? ' neg' : '')}>{amt(v)}</td>
    </tr>
  );
}

export function FolioView({ id }: { id: number | string }) {
  const { pid, can } = useSession();
  const [f, setF] = useState<any>(null);
  const [err, setErr] = useState('');
  const [post, setPost] = useState<null | 'charge' | 'payment'>(null);
  const data = useFolioData(pid);
  const load = useCallback(() => api(`/p/${pid}/folios/${id}`).then((r) => { setF(r); setErr(''); }).catch((e) => setErr(e.message)), [pid, id]);
  useEffect(() => { load(); }, [load]);

  if (err) return <div className="err">{err}</div>;
  if (!f) return <div className="muted">Loading…</div>;
  const open = f.status === 'open';
  const L: any[] = f.lines;
  const left = L.filter((l) => l.debit !== 0), right = L.filter((l) => l.credit !== 0);
  const t = f.totals;
  const close = async () => {
    try { await api(`/p/${pid}/folios/${f.id}/close`, { method: 'POST' }); toast('Account closed'); load(); } catch (e: any) { toast(e.message); }
  };

  return (
    <>
      <div className="fd-head">
        <div>
          <h1>{f.folio_no} · {f.name}</h1>
          <div className="sub">
            {f.kind === 'guest'
              ? <>Guest folio · <Link href={`/frontdesk?res=${f.reservation_id}`}>{f.res_no}</Link> · Room {f.room_numbers || '–'} · {fdy(f.arrival)} → {fdy(f.departure)}{f.company ? ' · ' + f.company : ''}</>
              : <>House account (non-guest)</>}
            {' · '}<span className={'st ' + (open ? 'ih' : 'co')}>{open ? 'Open' : 'Closed'}</span>
          </div>
        </div>
        <span className="sp" />
        {open && can('folio.post') && <><button className="btn pri-w" onClick={() => setPost('charge')}>Post charges</button><button className="btn pri-w" onClick={() => setPost('payment')}>Take payment</button></>}
        {open && f.kind === 'house' && can('folio.house') && <button className="btn ghost-w" onClick={close}>Close account</button>}
        <button className="btn ghost-w" onClick={() => window.print()}>Print</button>
      </div>

      <div className="kpis">
        <div className="kpi"><div className="k">Charges (gross)</div><div className="v">{amt(t.gross)}</div></div>
        <div className="kpi"><div className="k">Service charge</div><div className="v">{amt(t.service_charge)}</div></div>
        <div className="kpi"><div className="k">Tax</div><div className="v">{amt(t.tax)}</div></div>
        <div className="kpi"><div className="k">Discount (907)</div><div className="v">{amt(t.discount)}</div></div>
        <div className="kpi"><div className="k">Payments + advance</div><div className="v">{amt(t.paid + t.deposit)}</div></div>
        <div className={'kpi ' + (t.balance > 0 ? 'due' : t.balance < 0 ? 'cr' : 'zero')}><div className="k">{t.balance < 0 ? 'Credit (advance held)' : 'Balance due'}</div><div className="v">PKR {amt(Math.abs(t.balance))}</div></div>
      </div>

      <div className="folio2">
        <section className="card">
          <div className="card-h"><span className="card-t">Charges <small>left · debit</small></span></div>
          <div className="fscroll"><table className="tbl ftbl"><thead><tr><th>Code</th><th>Description</th><th className="r">PKR</th></tr></thead>
            <tbody>{left.length ? left.map((l) => <Row key={l.id} l={l} side="d" />) : <tr><td colSpan={3} className="muted empty">No charges yet</td></tr>}</tbody></table></div>
          <div className="ftot"><span>Total charges</span><b>{amt(t.charges)}</b></div>
        </section>
        <section className="card">
          <div className="card-h"><span className="card-t">Payments &amp; credits <small>right · credit</small></span></div>
          <div className="fscroll"><table className="tbl ftbl"><thead><tr><th>Code</th><th>Description</th><th className="r">PKR</th></tr></thead>
            <tbody>{right.length ? right.map((l) => <Row key={l.id} l={l} side="c" />) : <tr><td colSpan={3} className="muted empty">No payments yet</td></tr>}</tbody></table></div>
          <div className="ftot"><span>Total payments</span><b>{amt(t.payments)}</b></div>
        </section>
      </div>
      <div className={'balbar ' + (t.balance > 0 ? 'due' : t.balance < 0 ? 'cr' : 'zero')}>
        {t.balance > 0 ? `Balance due: PKR ${amt(t.balance)}` : t.balance < 0 ? `Credit balance (advance held): PKR ${amt(-t.balance)}` : 'Settled · balance zero'}
        {f.kind === 'guest' && f.estimate ? <span className="muted"> · booking estimate PKR {amt(f.estimate)}</span> : null}
      </div>

      {post && <PostDialog pid={pid} folio={f} {...data} startTab={post} onClose={() => setPost(null)} onDone={load} />}
    </>
  );
}
