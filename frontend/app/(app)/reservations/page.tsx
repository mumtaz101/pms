'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { addDays, fd, pk, STATUS } from '@/lib/fmt';

const VIEWS: Record<string, (bd: string) => Record<string, string>> = {
  'Arrivals today': (bd) => ({ arrival: bd, status: 'tentative,confirmed,in_house' }),
  'In house': () => ({ status: 'in_house' }),
  'Future': (bd) => ({ from: addDays(bd, 1), status: 'tentative,confirmed' }),
  'Tentative': () => ({ status: 'tentative' }),
  'Cancelled / no-show': () => ({ status: 'cancelled,no_show' }),
  'All': () => ({}),
};

export default function ReservationList() {
  const { pid, property, can } = useSession();
  const router = useRouter();
  const bd = property!.business_date;
  const [view, setView] = useState('Future');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ ...VIEWS[view](bd), ...(q ? { q } : {}) });
      api(`/p/${pid}/reservations?${p}`).then((r) => { setRows(r); setErr(''); }).catch((e) => setErr(e.message));
    }, 200);
    return () => clearTimeout(t);
  }, [pid, bd, view, q]);

  return (
    <>
      <div className="ptitle"><h1>Reservation list</h1><span className="sp" />{can('reservations.create') && <Link className="btn pri" href="/reservations/new">+ New booking</Link>}</div>
      <div className="bar">
        <div className="seg">{Object.keys(VIEWS).map((v) => <button key={v} className={v === view ? 'on' : ''} onClick={() => setView(v)}>{v}</button>)}</div>
        <input className="inp" placeholder="Search name, res no., phone, company" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 240px', maxWidth: 360 }} aria-label="Search reservations" />
        <span className="muted">{rows ? `${rows.length}${rows.length === 300 ? '+' : ''} bookings` : ''}</span>
      </div>
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
      <div className="card" style={{ marginTop: 10 }}>
        <div style={{ overflow: 'auto', maxHeight: 'calc(100vh - 200px)' }}>
          <table className="tbl">
            <thead><tr><th>Res no.</th><th>Guest</th><th>Status</th><th>Arrival</th><th>Departure</th><th className="r">Nights</th><th>Rooms</th><th>Source</th><th className="r">Total PKR</th></tr></thead>
            <tbody>
              {rows?.map((r) => (
                <tr key={r.id} className="click" onClick={() => router.push(`/reservations/${r.id}`)}>
                  <td><b>{r.res_no}</b></td>
                  <td>{r.guest_name}{r.phone && <div className="muted">{r.phone}</div>}</td>
                  <td><span className={'st ' + STATUS[r.status].cls}>{STATUS[r.status].label}</span></td>
                  <td>{fd(r.arrival)}</td><td>{fd(r.departure)}</td><td className="r">{r.nights}</td>
                  <td>{r.rooms} × {r.types}{r.room_numbers && <div className="muted">{r.room_numbers}</div>}</td>
                  <td>{r.source}</td><td className="r">{pk(r.grand_total)}</td>
                </tr>))}
              {rows && !rows.length && <tr><td colSpan={9} className="muted" style={{ padding: 20, textAlign: 'center' }}>No bookings</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
