'use client';
// Post charges / Take payment dialog: one code field (search by code or name), outlet only for F&B codes,
// reason + manager PIN only for reversal codes (199, 299, 399, 499, 599, 699, 999). No Reverse button.
import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { amt } from '@/lib/fmt';
import { toast } from '@/lib/toast';
import { Modal } from '@/components/Modal';

export interface Code { code: string; name: string; grp: string; kind: 'charge' | 'payment' | 'reversal'; taxes: string; rate: number; outlet_required: boolean; reversal_code: string | null; gl: string; active: boolean }
export const GROUPS: Record<string, { n: string; c: string }> = {
  room: { n: 'Room', c: '#6366f1' }, fb: { n: 'F&B', c: '#ea580c' }, ev: { n: 'Events / Halls', c: '#0891b2' }, tax: { n: 'Tax', c: '#64748b' },
  svc: { n: 'Services', c: '#16a34a' }, oth: { n: 'Other', c: '#a16207' }, pay: { n: 'Payments / Account', c: '#7c3aed' },
};

/** Same split as the server: discount first, service charge (303) on net, other taxes on net + SC. */
export function calc(codes: Record<string, Code>, c: Code, amount: number, disc: number) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const net = amount - disc;
  const list = c.taxes.split(',').map((t) => t.trim()).filter((t) => codes[t]);
  const sc = list.includes('303') ? r2(net * codes['303'].rate / 100) : 0;
  const taxes = list.filter((t) => t !== '303').map((t) => ({ code: t, name: codes[t].name, amt: r2((net + sc) * codes[t].rate / 100) })).filter((t) => t.amt);
  return { net, sc, taxes, total: r2(net + sc + taxes.reduce((s, t) => s + t.amt, 0)) };
}

const inTab = (c: Code, tab: 'charge' | 'payment') =>
  tab === 'payment' ? c.kind === 'payment' || c.code === '999' : c.kind === 'charge' || (c.kind === 'reversal' && c.code !== '999');

export function PostDialog({ pid, folio, codes, outlets, reasons, startTab = 'charge', onClose, onDone }: {
  pid: number; folio: any; codes: Code[]; outlets: any[]; reasons: string[]; startTab?: 'charge' | 'payment'; onClose: () => void; onDone: () => void;
}) {
  const byCode = useMemo(() => Object.fromEntries(codes.map((c) => [c.code, c])), [codes]);
  const [tab, setTab] = useState<'charge' | 'payment'>(startTab);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [disc, setDisc] = useState('');
  const [outlet, setOutlet] = useState('');
  const [remark, setRemark] = useState('');
  const [rev, setRev] = useState('');
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const code: Code | undefined = byCode[q.trim()];
  const okCode = code && code.active && inTab(code, tab);
  const isRev = okCode && code!.kind === 'reversal';
  const n = (s: string) => Number(String(s).replace(/,/g, '')) || 0;
  const matches = q && open ? codes.filter((c) => c.active && inTab(c, tab) && (c.code.startsWith(q) || c.name.toLowerCase().includes(q.toLowerCase()))).slice(0, 8) : [];

  // Postings this reversal code can reverse (same folio, something left to reverse).
  const targets = useMemo(() => {
    if (!isRev) return [];
    const L: any[] = folio.lines;
    return code!.code === '999'
      ? L.filter((l) => l.line_type === 'payment' && l.credit - l.reversed > 0)
      : L.filter((l) => l.line_type === 'charge' && byCode[l.code]?.reversal_code === code!.code && l.debit - l.reversed > 0);
  }, [isRev, code, folio.lines, byCode]);
  const target = targets.find((t) => String(t.id) === rev);
  const left = target ? (target.line_type === 'payment' ? target.credit : target.debit) - target.reversed : 0;

  const pick = (c: Code) => { setQ(c.code); setOpen(false); setErr(''); setRev(''); };
  const switchTab = (t: 'charge' | 'payment') => { setTab(t); setQ(''); setRev(''); setErr(''); };

  let preview: React.ReactNode = 'Type a code. Amount, service charge and tax show here.';
  if (q && !code) preview = <span className="neg">This code is not in the list.</span>;
  else if (code && !code.active) preview = <span className="neg">{code.code} {code.name} is disabled.</span>;
  else if (code && !inTab(code, tab)) preview = <span>{code.code} {code.name} is a {tab === 'charge' ? 'Payment' : 'Charge'} tab code. <a href="#" onClick={(e) => { e.preventDefault(); switchTab(tab === 'charge' ? 'payment' : 'charge'); setQ(code.code); }}>Open {tab === 'charge' ? 'Payment' : 'Charge'} tab</a></span>;
  else if (okCode && isRev) preview = target ? <>Reverses <b>{target.code} {target.description}</b>, up to {amt(left)} left. Linked discount, service charge and tax reverse in the same ratio (399).</> : 'Pick the posting to reverse.';
  else if (okCode && code!.kind === 'payment') preview = n(amount) ? <>Credit <b>{amt(n(amount))}</b> on the right side.</> : 'Enter amount.';
  else if (okCode) {
    const a = n(amount), d = n(disc);
    if (!a) preview = 'Enter amount.';
    else {
      const r = calc(byCode, code!, a, d);
      preview = <>Amount {amt(a)}{d ? <> − discount {amt(d)} = net {amt(r.net)}</> : null}{r.sc ? <> + service charge {amt(r.sc)}</> : null}
        {r.taxes.map((t) => <span key={t.code}> + {t.name} {amt(t.amt)}</span>)} = <b>{amt(r.total)}</b></>;
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (!okCode) return setErr('Pick a valid code.');
    if (!(n(amount) > 0)) return setErr('Enter amount.');
    if (isRev) {
      if (!target) return setErr('Pick the posting to reverse.');
      if (!reason) return setErr('Pick a reason.');
      if (reason === 'Other' && !remark.trim()) return setErr('Write a remark when the reason is Other.');
      if (!pin) return setErr('Manager PIN is needed.');
    } else if (code!.outlet_required && !outlet) return setErr('This code needs an outlet.');
    setBusy(true);
    try {
      const body: any = { code: code!.code, amount: n(amount), remark: remark.trim() || undefined };
      if (isRev) Object.assign(body, { reverses_id: target.id, reason, pin });
      else if (code!.kind === 'charge') Object.assign(body, { discount: n(disc) || undefined, outlet: code!.outlet_required ? outlet : undefined });
      const r = await api(`/p/${pid}/folios/${folio.id}/post`, { method: 'POST', body });
      toast(r.message);
      setQ(''); setAmount(''); setDisc(''); setRemark(''); setRev(''); setReason(''); setPin(''); setOutlet('');
      onDone();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <Modal title={`Post to ${folio.folio_no} · ${folio.name}`} onClose={onClose} wide>
      <form className="full post" onSubmit={submit}>
        <div className="seg" role="tablist">
          <button type="button" className={tab === 'charge' ? 'on' : ''} onClick={() => switchTab('charge')}>Charge</button>
          <button type="button" className={tab === 'payment' ? 'on' : ''} onClick={() => switchTab('payment')}>Payment</button>
        </div>
        <div className="pgrid">
          <label className="ac">{tab === 'charge' ? 'Charge code (101, 201… or reversal 199)' : 'Payment code (901, 902… or refund 999)'}
            <input className="inp" autoFocus value={q} placeholder="Type code or name" aria-label="Code"
              onChange={(e) => { setQ(e.target.value); setOpen(true); setRev(''); }} onBlur={() => setTimeout(() => setOpen(false), 150)}
              onKeyDown={(e) => { if (e.key === 'Enter' && matches.length && !byCode[q.trim()]) { e.preventDefault(); pick(matches[0]); } }} />
            {matches.length > 0 && !(code && matches.length === 1 && matches[0].code === code.code) && (
              <ul className="aclist">{matches.map((c) => (
                <li key={c.code} onMouseDown={() => pick(c)}><b>{c.code}</b> {c.name}{c.kind === 'reversal' && <span className="chip rv">reversal</span>}</li>))}</ul>)}
            {okCode && <span className="res"><i className="dot" style={{ background: GROUPS[code!.grp]?.c }} />{code!.code} {code!.name} · {GROUPS[code!.grp]?.n}</span>}
          </label>
          <label>Amount (PKR)<input className="inp" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={isRev && left ? String(left) : '0'} /></label>
          {okCode && code!.kind === 'charge' && <label>Discount (907)<input className="inp" inputMode="decimal" value={disc} onChange={(e) => setDisc(e.target.value)} placeholder="0" /></label>}
          {okCode && code!.kind === 'charge' && code!.outlet_required && (
            <label>Outlet<select className="inp" value={outlet} onChange={(e) => setOutlet(e.target.value)}>
              <option value="">Select outlet…</option>{outlets.filter((o) => o.active).map((o) => <option key={o.id}>{o.name}</option>)}</select></label>)}
          {isRev && (
            <label className="span2">Posting to reverse<select className="inp" value={rev} onChange={(e) => { setRev(e.target.value); const t = targets.find((x) => String(x.id) === e.target.value); if (t) setAmount(String((t.line_type === 'payment' ? t.credit : t.debit) - t.reversed)); }}>
              <option value="">{targets.length ? 'Select…' : 'Nothing on this folio to reverse with this code'}</option>
              {targets.map((t) => <option key={t.id} value={t.id}>{t.code} {t.description}{t.outlet ? ' · ' + t.outlet : ''} · {t.business_date} · left {amt((t.line_type === 'payment' ? t.credit : t.debit) - t.reversed)}</option>)}
            </select></label>)}
          {isRev && <label>Reason<select className="inp" value={reason} onChange={(e) => setReason(e.target.value)}><option value="">Select…</option>{reasons.map((r) => <option key={r}>{r}</option>)}</select></label>}
          {isRev && <label>Manager PIN<input className="inp" type="password" inputMode="numeric" maxLength={6} autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></label>}
          <label className="span2">Remark<input className="inp" value={remark} onChange={(e) => setRemark(e.target.value)} placeholder={isRev ? 'Needed when reason is Other' : 'Optional (table no., voucher no.…)'} /></label>
        </div>
        <div className="note">{preview}</div>
        {err && <div className="err">{err}</div>}
        <div className="row2" style={{ justifyContent: 'space-between' }}>
          <span className="muted">Balance now: <b>{amt(folio.totals.balance)}</b></span>
          <span className="row2"><button type="button" className="btn" onClick={onClose}>Close</button>
            <button className={'btn ' + (isRev ? 'danger' : 'pri')} disabled={busy}>{isRev ? 'Reverse' : tab === 'charge' ? 'Post charge' : 'Take payment'}</button></span>
        </div>
      </form>
    </Modal>
  );
}
