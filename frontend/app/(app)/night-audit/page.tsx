'use client';
// Night audit: checks pending arrivals / departures, posts tonight's room charge (101 + SC + tax) to every in-house room,
// then moves the business date one day forward.
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { amt, fdy } from '@/lib/fmt';
import { toast } from '@/lib/toast';

export default function NightAudit() {
  const { pid, can, reload } = useSession();
  const [p, setP] = useState<any>(null);
  const [noShows, setNoShows] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<any>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api(`/p/${pid}/night-audit`).then(setP).catch((e) => setErr(e.message)), [pid]);
  useEffect(() => { load(); }, [load]);
  if (err && !p) return <div className="err">{err}</div>;
  if (!p) return <div className="muted">Loading…</div>;
  const dep = p.pending_departures as any[], arr = p.pending_arrivals as any[];
  const run = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api(`/p/${pid}/night-audit`, { method: 'POST', body: { no_shows: noShows } });
      setDone(r); toast(`Business date is now ${fdy(r.business_date)}`); await reload(); await load(); setNoShows(false);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="fd-head"><div><h1>Night audit</h1><div className="sub">Closes {fdy(p.business_date)} and opens {fdy(p.next_date)}</div></div></div>
      {done && <div className="okbox" style={{ marginTop: 10 }}>Closed {fdy(done.closed_date)}: {done.room_nights_posted} room nights posted (PKR {amt(done.room_revenue)} before SC and tax), {done.no_shows} no-show. Business date is now {fdy(done.business_date)}.</div>}
      <div className="na-grid">
        <section className="card"><div className="card-h"><span className="card-t">1 · Departures not checked out</span><span className={'st ' + (dep.length ? 'cx' : 'ih')}>{dep.length ? dep.length + ' pending' : 'OK'}</span></div>
          <div className="card-b">{dep.length ? <><p className="muted">These guests should have left. Check them out or extend the stay first. The audit cannot run until this list is empty.</p>
            <table className="mini"><tbody>{dep.map((d) => <tr key={d.id}><td><Link href={`/frontdesk?tab=departures&res=${d.id}`}>{d.res_no}</Link></td><td>{d.guest_name}</td><td>{fdy(d.departure)}</td></tr>)}</tbody></table></> : <span className="muted">Everyone due out has checked out.</span>}</div></section>
        <section className="card"><div className="card-h"><span className="card-t">2 · Arrivals not checked in</span><span className={'st ' + (arr.length ? 'tn' : 'ih')}>{arr.length ? arr.length + ' pending' : 'OK'}</span></div>
          <div className="card-b">{arr.length ? <>
            <table className="mini"><tbody>{arr.map((d) => <tr key={d.id}><td><Link href={`/frontdesk?tab=arrivals&res=${d.id}`}>{d.res_no}</Link></td><td>{d.guest_name}</td><td>{d.status}</td></tr>)}</tbody></table>
            <label className="chk" style={{ marginTop: 8 }}><input type="checkbox" checked={noShows} onChange={(e) => setNoShows(e.target.checked)} /> Mark these {arr.length} as no-show (fee = 1st night, kept on the booking)</label></> : <span className="muted">All arrivals are in.</span>}</div></section>
        <section className="card"><div className="card-h"><span className="card-t">3 · Room charges for tonight</span><span className="st cf">{p.to_post} to post</span></div>
          <div className="card-b"><p className="muted">101 Room Charge + service charge + sales tax on each in-house room. Total room revenue PKR {amt(p.room_revenue)} (before SC and tax).</p>
            <div style={{ maxHeight: 260, overflow: 'auto' }}><table className="mini"><thead><tr><th>Room</th><th>Res</th><th>Guest</th><th className="r">Rate</th><th /></tr></thead>
              <tbody>{p.room_nights.map((n: any) => <tr key={n.line_id}><td>{n.room || '–'}</td><td>{n.res_no}</td><td>{n.guest_name}</td><td className="r">{amt(n.rate)}</td><td>{n.posted ? 'posted' : ''}</td></tr>)}</tbody></table></div></div></section>
        <section className="card"><div className="card-h"><span className="card-t">4 · Roll business date</span></div>
          <div className="card-b stack">
            <div>{fdy(p.business_date)} → <b>{fdy(p.next_date)}</b></div>
            {err && <div className="err">{err}</div>}
            {can('nightaudit.run')
              ? <button className="btn pri" disabled={busy || dep.length > 0 || (arr.length > 0 && !noShows)} onClick={run}>{busy ? 'Running…' : 'Run night audit'}</button>
              : <div className="muted">Only the duty manager or admin can run the night audit.</div>}
          </div></section>
      </div>
    </>
  );
}
