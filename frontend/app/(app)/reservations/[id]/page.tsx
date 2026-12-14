'use client';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { fdy } from '@/lib/fmt';
import { BookingForm } from '@/components/BookingForm';

export default function ReservationPage() {
  const { id } = useParams<{ id: string }>();
  const { pid } = useSession();
  const [res, setRes] = useState<any>(null);
  const [ver, setVer] = useState(0);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    api(`/p/${pid}/reservations/${id}`).then((r) => { setRes(r); setVer((v) => v + 1); setErr(''); }).catch((e) => setErr(e.message));
  }, [pid, id]);
  useEffect(() => { load(); }, [load]);
  if (err) return <div className="err">{err} · <Link href="/reservations">Back to list</Link></div>;
  if (!res) return <div className="muted">Loading…</div>;
  return (
    <>
      <div className="ptitle">
        <h1>{res.res_no} · {res.guest_name}</h1>
        <span className="muted">{fdy(res.arrival)} → {fdy(res.departure)} · {res.nights} night{res.nights === 1 ? '' : 's'} · booked {new Date(res.created_at).toLocaleDateString()}</span>
      </div>
      <BookingForm key={ver} existing={res} reload={load} />
    </>
  );
}
