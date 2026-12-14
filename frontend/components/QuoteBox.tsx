'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { fd, pk } from '@/lib/fmt';

export interface Quote {
  currency: string; service_rate: number; tax_rate: number; lines: any[];
  room_total: number; service: number; tax: number; grand_total: number;
  issues: { level: 'block' | 'override'; msg: string }[]; ok: boolean;
}

/** Live price + checks from the server (night by night, 10% service charge, 16% tax). */
export function QuoteBox({ pid, lines, reservationId, onQuote, showNights = true }: {
  pid: number; lines: any[]; reservationId?: number; onQuote?: (q: Quote | null) => void; showNights?: boolean;
}) {
  const [q, setQ] = useState<Quote | null>(null);
  const [err, setErr] = useState('');
  const key = JSON.stringify(lines);
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await api<Quote>(`/p/${pid}/reservations/quote`, { method: 'POST', body: { lines, reservation_id: reservationId } });
        if (live) { setQ(r); setErr(''); onQuote?.(r); }
      } catch (e: any) { if (live) { setQ(null); setErr(e.message); onQuote?.(null); } }
    }, 250);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, key, reservationId]);

  if (err) return <div className="warn">{err}</div>;
  if (!q) return <div className="muted">Pricing…</div>;
  return (
    <div className="stack">
      {showNights && q.lines.map((l, i) => (
        <div key={i}>
          <div className="muted" style={{ fontWeight: 700 }}>Room {i + 1}: {l.room_type.code} · {l.rate_plan.code}{l.room_number ? ' · ' + l.room_number : ''} · {l.nights.length} night{l.nights.length > 1 ? 's' : ''}</div>
          <div className="nights">{l.nights.map((n: any) => <span key={n.day} title={n.day}>{fd(n.day)} · {pk(n.rate)}</span>)}</div>
        </div>
      ))}
      <div className="tot">
        <div><span>Room charges</span><span>{pk(q.room_total)}</span></div>
        <div><span>Service charge {Math.round(q.service_rate * 100)}%</span><span>{pk(q.service)}</span></div>
        <div><span>Sales tax {Math.round(q.tax_rate * 100)}%</span><span>{pk(q.tax)}</span></div>
        <div className="g"><span>Total ({q.currency})</span><span>{pk(q.grand_total)}</span></div>
      </div>
      {q.issues.map((i, n) => <div key={n} className={'warn' + (i.level === 'block' ? ' bad' : '')}>{i.level === 'block' ? '⛔ ' : '⚠ '}{i.msg}</div>)}
    </div>
  );
}
