'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { amt } from '@/lib/fmt';
import { toast } from '@/lib/toast';
import { Modal } from '@/components/Modal';

export function FolioList({ kind }: { kind: 'guest' | 'house' }) {
  const { pid, can } = useSession();
  const router = useRouter();
  const [status, setStatus] = useState('open');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [create, setCreate] = useState(false);
  const [name, setName] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ kind, ...(status ? { status } : {}), ...(q ? { q } : {}) });
      api(`/p/${pid}/folios?${p}`).then(setRows).catch((e) => toast(e.message));
    }, 200);
    return () => clearTimeout(t);
  }, [pid, kind, status, q]);

  const add = async () => {
    try { const f = await api(`/p/${pid}/folios`, { method: 'POST', body: { name } }); router.push(`/folios/${f.id}`); }
    catch (e: any) { toast(e.message); }
  };
  const total = rows?.reduce((s, r) => s + r.balance, 0) || 0;

  return (
    <>
      <div className="ptitle">
        <h1>{kind === 'house' ? 'House accounts' : 'Guest folios'}</h1>
        <span className="muted">{kind === 'house' ? 'Non-guest accounts: walk-in restaurant sales, event deposits, staff meals.' : 'One folio per reservation. Opens at check-in (or earlier for an advance).'}</span>
        <span className="sp" />
        {kind === 'house' && can('folio.house') && <button className="btn pri" onClick={() => setCreate(true)}>+ New house account</button>}
      </div>
      <div className="bar">
        <div className="seg">{[['open', 'Open'], ['closed', 'Closed'], ['', 'All']].map(([k, l]) => <button key={k} className={status === k ? 'on' : ''} onClick={() => setStatus(k)}>{l}</button>)}</div>
        <input className="inp" placeholder="Search name or folio no." value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 220px', maxWidth: 320 }} aria-label="Search folios" />
        <span className="muted">{rows ? `${rows.length} accounts · balance PKR ${amt(total)}` : ''}</span>
      </div>
      <div className="card" style={{ marginTop: 10 }}>
        <div style={{ overflow: 'auto', maxHeight: 'calc(100vh - 200px)' }}>
          <table className="tbl">
            <thead><tr><th>Folio</th><th>Name</th><th>Status</th><th className="r">Charges</th><th className="r">Payments</th><th className="r">Balance</th></tr></thead>
            <tbody>
              {rows?.map((r) => (
                <tr key={r.id} className="click" onClick={() => router.push(`/folios/${r.id}`)}>
                  <td><b>{r.folio_no}</b></td><td>{r.name}</td>
                  <td><span className={'st ' + (r.status === 'open' ? 'ih' : 'co')}>{r.status === 'open' ? 'Open' : 'Closed'}</span></td>
                  <td className="r">{amt(r.charges)}</td><td className="r">{amt(r.payments)}</td>
                  <td className={'r' + (r.balance > 0 ? ' due-t' : '')}><b>{amt(r.balance)}</b></td>
                </tr>))}
              {rows && !rows.length && <tr><td colSpan={6} className="muted empty">Nothing here</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {create && (
        <Modal title="New house account" onClose={() => setCreate(false)} foot={<><button className="btn" onClick={() => setCreate(false)}>Cancel</button><button className="btn pri" onClick={add} disabled={!name.trim()}>Open account</button></>}>
          <label className="full">Account name<input className="inp" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Khan wedding deposit · 20 Dec" /></label>
          <p className="full muted">Walk-in sale: post 201 / 202 with the outlet, then settle at once with 901 / 902 so the balance is zero. Event deposit: take 906, later 912 forfeit or 999 refund.</p>
        </Modal>)}
    </>
  );
}
