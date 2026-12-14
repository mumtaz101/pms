'use client';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { BookingForm } from '@/components/BookingForm';

function NewBooking() {
  const sp = useSearchParams();
  const n = (k: string) => (sp.get(k) ? Number(sp.get(k)) : undefined);
  return (
    <>
      <div className="ptitle"><h1>New booking</h1><span className="muted">Guest & channel · Stay, room & tariff · Quote & confirm</span></div>
      <BookingForm prefill={{ room_type_id: n('type'), rate_plan_id: n('plan'), arrival: sp.get('arr') || undefined, departure: sp.get('dep') || undefined, room_id: n('room') ?? null }} />
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<div className="muted">Loading…</div>}><NewBooking /></Suspense>;
}
