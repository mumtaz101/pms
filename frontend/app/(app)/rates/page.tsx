'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { addDays, dow, fd, fdy, isWE, pk, STATUS } from '@/lib/fmt';
import { toast } from '@/lib/toast';
import { Modal } from '@/components/Modal';
import { QuoteBox } from '@/components/QuoteBox';
import { onDataChanged, openBooking } from '@/lib/events';
import { PageHead } from '@/components/ui';

interface Grid {
  days: string[];
  types: { id: number; code: string; name: string; color: string; max_occupancy: number }[];
  plans: { id: number; code: string; name: string; cancel_policy: string }[];
  cells: Record<number, Record<string, any>>;
}
interface Tape { days: string[]; rooms: any[]; stays: any[]; unassigned: any[]; blocks: any[] }
type Sel = { kind: 'type' | 'room'; key: number; a: string; b: string } | null;

const heat = (av: number, tot: number) => {
  if (av < 0) return 'h-neg';
  if (av === 0) return 'h-zero';
  const f = av / Math.max(1, tot);
  return f <= 0.2 ? 'h-lo' : f <= 0.4 ? 'h-md' : 'h-hi';
};

export default function AvailabilityPage() {
  const { pid, property, can } = useSession();
  const bd = property!.business_date;
  const [from, setFrom] = useState(bd);
  const [span, setSpan] = useState(14);
  const [view, setView] = useState<'type' | 'room'>('type');
  const [typeF, setTypeF] = useState(0);
  const [planId, setPlanId] = useState(0);
  const [showRates, setShowRates] = useState(true);
  const [showRx, setShowRx] = useState(true);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<Record<number, boolean>>({});
  const [grid, setGrid] = useState<Grid | null>(null);
  const [tape, setTape] = useState<Tape | null>(null);
  const [sel, setSel] = useState<Sel>(null);
  const [drag, setDrag] = useState(false);
  const [panel, setPanel] = useState<{ k: 'day'; day: string } | { k: 'sel' } | { k: 'bk'; stay?: any; block?: any }>({ k: 'day', day: bd });
  const [edit, setEdit] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { setFrom(bd); setPanel({ k: 'day', day: bd }); setSel(null); setTypeF(0); setPlanId(0); }, [pid, bd]);

  const load = useCallback(async () => {
    setErr('');
    try {
      const g = await api<Grid>(`/p/${pid}/availability?from=${from}&days=${span}`);
      setGrid(g);
      setPlanId((p) => (g.plans.some((x) => x.id === p) ? p : g.plans[0]?.id || 0));
      if (view === 'room') setTape(await api<Tape>(`/p/${pid}/tape-chart?from=${from}&days=${span}`));
    } catch (e: any) { setErr(e.message); }
  }, [pid, from, span, view]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => onDataChanged(load), [load]);

  const types = useMemo(() => (grid ? grid.types.filter((t) => !typeF || t.id === typeF) : []), [grid, typeF]);
  const days = grid?.days || [];
  const cols = `178px repeat(${span}, minmax(${span === 30 ? 54 : 62}px, 1fr))`;
  const plan = grid?.plans.find((p) => p.id === planId);
  const cell = (t: number, d: string) => grid!.cells[t]?.[d];
  const tot = (d: string) => types.reduce((s, t) => {
    const c = cell(t.id, d); if (!c) return s;
    for (const k of ['total', 'ooo', 'booked', 'avail', 'arrivals', 'departures', 'revenue']) s[k] = (s[k] || 0) + c[k];
    return s;
  }, {} as Record<string, number>);

  // ---- selection (drag or click-click across one row) ----
  const inSel = (kind: string, key: number, d: string) => !!sel && sel.kind === kind && sel.key === key &&
    d >= (sel.a < sel.b ? sel.a : sel.b) && d <= (sel.a < sel.b ? sel.b : sel.a);
  const down = (kind: 'type' | 'room', key: number, d: string) => {
    if (sel && panel.k === 'sel' && sel.kind === kind && sel.key === key && sel.a === sel.b && d > sel.a) { setSel({ ...sel, b: d }); return; }
    setSel({ kind, key, a: d, b: d }); setDrag(true); setPanel({ k: 'sel' });
  };
  const enter = (kind: string, key: number, d: string) => { if (drag && sel && sel.kind === kind && sel.key === key) setSel({ ...sel, b: d }); };
  useEffect(() => { const up = () => setDrag(false); window.addEventListener('mouseup', up); return () => window.removeEventListener('mouseup', up); }, []);
  const range = sel ? { a: sel.a < sel.b ? sel.a : sel.b, b: addDays(sel.a < sel.b ? sel.b : sel.a, 1) } : null;
  const selType = sel ? (sel.kind === 'type' ? sel.key : tape?.rooms.find((r) => r.id === sel.key)?.room_type_id) : 0;
  const selRoom = sel?.kind === 'room' ? tape?.rooms.find((r) => r.id === sel.key) : null;

  const header = (label: string) => (
    <div className="row hd" style={{ gridTemplateColumns: cols }}>
      <div className="c0"><span className="muted" style={{ fontWeight: 700 }}>{label}</span><span className="tsub">{fd(days[0])} – {fd(days[days.length - 1])}</span></div>
      {days.map((d) => (
        <div key={d} className={'dh' + (isWE(d) ? ' we' : '') + (d === bd ? ' today' : '') + (panel.k === 'day' && panel.day === d ? ' sel' : '')}
          onClick={() => { setPanel({ k: 'day', day: d }); setSel(null); }} title="Click for day summary">
          {dow(d)}<b>{fd(d)}</b>
        </div>))}
    </div>
  );

  const typeGrid = () => (
    <>
      {header('Room type')}
      {types.map((t) => (
        <div key={t.id}>
          <div className="row" style={{ gridTemplateColumns: cols }}>
            <div className="c0">
              <div className="tname">
                <button className="xbtn" onClick={() => setOpen({ ...open, [t.id]: !open[t.id] })} aria-expanded={!!open[t.id]} aria-label={'Breakdown ' + t.name}>{open[t.id] ? '−' : '+'}</button>
                <span className="dot" style={{ background: t.color }} />{t.name}
              </div>
              <div className="tsub">{t.code} · {cell(t.id, days[0])?.total} rooms · max {t.max_occupancy}</div>
            </div>
            {days.map((d) => {
              const c = cell(t.id, d); const r = c.rx;
              return (
                <div key={d} className="cell">
                  <div className={'av ' + heat(c.avail, c.total) + (inSel('type', t.id, d) ? ' insel' : '')} role="button" tabIndex={0}
                    title={`${t.name} · ${fd(d)}: ${c.avail} available of ${c.total} (booked ${c.booked}, out of order ${c.ooo})`}
                    onMouseDown={() => down('type', t.id, d)} onMouseEnter={() => enter('type', t.id, d)}
                    onKeyDown={(e) => e.key === 'Enter' && down('type', t.id, d)}>
                    {showRx && (r.stop_sell ? <span className="rx ss" title="Stop-sell">SS</span> : r.cta ? <span className="rx cta" title="Closed to arrival">CTA</span> : r.ctd ? <span className="rx cta" title="Closed to departure">CTD</span> : null)}
                    {showRx && r.min_stay > 1 && <span className="rx mls" title={`Minimum stay ${r.min_stay} nights`}>M{r.min_stay}</span>}
                    <span className="n">{c.avail}</span>
                    {showRates && <span className="r" style={c.overrides.includes(planId) ? { color: '#b45309' } : undefined}>{c.rates[planId] ? (c.rates[planId] / 1000).toFixed(1) + 'k' : '–'}</span>}
                  </div>
                </div>);
            })}
          </div>
          {open[t.id] && ([['Booked', 'booked'], ['Out of order', 'ooo'], ['Arrivals', 'arrivals'], ['Departures', 'departures']] as const).map(([lab, k]) => (
            <div key={k} className="row sub" style={{ gridTemplateColumns: cols }}>
              <div className="c0">{lab}</div>
              {days.map((d) => <div key={d} className="cell" style={k === 'ooo' && cell(t.id, d)[k] ? { color: '#be123c', fontWeight: 700 } : undefined}>{cell(t.id, d)[k] || '·'}</div>)}
            </div>))}
        </div>
      ))}
      {([
        ['Total available', (c: any) => <b style={{ color: c.avail <= 0 ? '#be123c' : '#0b4f8a', fontSize: 13 }}>{c.avail}</b>],
        ['Occupancy', (c: any) => { const o = Math.round((100 * c.booked) / Math.max(1, c.total - c.ooo)); const col = o >= 90 ? '#be123c' : o >= 75 ? '#d97706' : '#059669';
          return <div className="occ"><span>{o}%</span><span className="track"><span className="fill" style={{ display: 'block', width: Math.min(100, o) + '%', background: col }} /></span></div>; }],
        ['Arrivals / Departures', (c: any) => `${c.arrivals} / ${c.departures}`],
        ['Out of order', (c: any) => (c.ooo ? <span style={{ color: '#be123c' }}>{c.ooo}</span> : '·')],
        ['Room revenue (k)', (c: any) => (c.revenue ? (c.revenue / 1000).toFixed(0) : '·')],
      ] as const).map(([lab, f], i) => (
        <div key={lab} className={'row ft' + (i === 0 ? ' first' : '')} style={{ gridTemplateColumns: cols }}>
          <div className="c0">{lab}</div>
          {days.map((d) => <div key={d} className="cell">{f(tot(d))}</div>)}
        </div>))}
    </>
  );

  const roomGrid = () => {
    if (!tape) return <div className="card-b muted">Loading tape chart…</div>;
    const a0 = days[0], a1 = addDays(days[days.length - 1], 1);
    const col = (d: string) => days.indexOf(d) + 2;
    const ql = q.trim().toLowerCase();
    return (
      <>
        {header('Room')}
        {types.map((t) => (
          <div key={t.id}>
            <div className="row gh" style={{ gridTemplateColumns: cols }}>
              <div className="c0"><div className="tname"><span className="dot" style={{ background: t.color }} />{t.name}</div></div>
              {days.map((d) => { const c = cell(t.id, d); return <div key={d} className={'cell' + (c.avail <= 0 ? ' z' : '')}>{c.avail} free</div>; })}
            </div>
            {tape.rooms.filter((r) => r.room_type_id === t.id).map((r) => (
              <div key={r.id} className="row rm" style={{ gridTemplateColumns: cols }}>
                <div className="c0"><span><span className="no">{r.number}</span> <span className="ty">{t.code}</span></span>
                  <span className={'hk ' + ({ clean: 'cl', dirty: 'di', inspected: 'ins' } as any)[r.hk_status]} title="Housekeeping">{r.hk_status}</span></div>
                {days.map((d, i) => (
                  <div key={d} className={'cell free' + (isWE(d) ? ' we' : '') + (d === bd ? ' tcol' : '') + (inSel('room', r.id, d) ? ' insel' : '')}
                    style={{ gridColumn: i + 2 }} onMouseDown={() => down('room', r.id, d)} onMouseEnter={() => enter('room', r.id, d)} />))}
                {tape.blocks.filter((b) => b.room_id === r.id).map((b) => {
                  const s = b.start_date < a0 ? a0 : b.start_date, e = b.end_date > a1 ? a1 : b.end_date;
                  return <div key={'b' + b.id} className={'bk oo' + (b.start_date < a0 ? ' cut-l' : '')} title={'Out of order · ' + b.reason}
                    style={{ gridColumn: `${col(s)} / ${e === a1 ? span + 2 : col(e)}` }} onClick={() => { setSel(null); setPanel({ k: 'bk', block: b }); }}>OOO · {b.reason}</div>;
                })}
                {tape.stays.filter((x) => x.room_id === r.id).map((x) => {
                  const s = x.arrival < a0 ? a0 : x.arrival, e = x.departure > a1 ? a1 : x.departure;
                  const hit = ql && (x.guest_name.toLowerCase().includes(ql) || x.res_no.toLowerCase().includes(ql));
                  const on = panel.k === 'bk' && panel.stay?.line_id === x.line_id;
                  return <div key={x.line_id} className={'bk ' + STATUS[x.status].cls + (hit ? ' hit' : '') + (x.arrival < a0 ? ' cut-l' : '') + (on ? ' selb' : '')}
                    title={`${x.res_no} · ${x.guest_name} · ${fd(x.arrival)} → ${fd(x.departure)} · ${x.source}`}
                    style={{ gridColumn: `${col(s)} / ${e === a1 ? span + 2 : col(e)}` }} onClick={() => { setSel(null); setPanel({ k: 'bk', stay: x }); }}>
                    {x.guest_name} · {Math.round((Date.parse(x.departure) - Date.parse(x.arrival)) / 864e5)}n</div>;
                })}
              </div>))}
          </div>
        ))}
      </>
    );
  };

  // ---- KPIs for the first day of the view ----
  const k = grid && days.length ? tot(days.includes(bd) ? bd : days[0]) : null;
  const kday = days.includes(bd) ? bd : days[0];
  const revenue = grid ? days.reduce((s, d) => s + (tot(d).revenue || 0), 0) : 0;

  const book = () => {
    if (!range || !selType) return;
    openBooking({ prefill: { room_type_id: selType, rate_plan_id: planId, arrival: range.a, departure: range.b, room_id: selRoom?.id || null } });
  };

  return (
    <div className="space-y-3">
      <PageHead title="Rates & Restrictions" sub="Availability by category or room, date-wise rates, stop-sell / CTA / CTD / min stay, room moves and out-of-order blocks." />
      <div className="bar" role="toolbar" aria-label="Availability filters">
        <div className="grp">
          <button className="btn" onClick={() => setFrom(addDays(from, -span))} aria-label="Previous period">◀</button>
          <button className="btn" onClick={() => setFrom(bd)}>Today</button>
          <button className="btn" onClick={() => setFrom(addDays(from, span))} aria-label="Next period">▶</button>
          <input type="date" className="inp" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} aria-label="Start date" />
        </div>
        <div className="grp"><span className="lbl">Days</span><div className="seg">{[7, 14, 30].map((n) => <button key={n} className={span === n ? 'on' : ''} onClick={() => setSpan(n)}>{n}</button>)}</div></div>
        <div className="grp"><span className="lbl">View</span><div className="seg">
          <button className={view === 'type' ? 'on' : ''} onClick={() => { setView('type'); setSel(null); setPanel({ k: 'day', day: bd }); }}>Room types</button>
          <button className={view === 'room' ? 'on' : ''} onClick={() => { setView('room'); setSel(null); setPanel({ k: 'day', day: bd }); }}>Rooms (tape chart)</button></div></div>
        <div className="grp"><span className="lbl">Type</span><select className="inp" value={typeF} onChange={(e) => setTypeF(Number(e.target.value))} aria-label="Room type filter">
          <option value={0}>All room types</option>{grid?.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
        <div className="grp"><span className="lbl">Rate</span><select className="inp" value={planId} onChange={(e) => setPlanId(Number(e.target.value))} aria-label="Rate plan">
          {grid?.plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <label className="chk"><input type="checkbox" checked={showRates} onChange={(e) => setShowRates(e.target.checked)} /> Rates</label>
        <label className="chk"><input type="checkbox" checked={showRx} onChange={(e) => setShowRx(e.target.checked)} /> Restrictions</label>
        {view === 'room' && <input className="inp" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find guest / res no." style={{ flex: '1 1 160px', maxWidth: 220 }} aria-label="Find guest or reservation" />}
      </div>

      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
      {k && (
        <div className="kpis">
          <div className="kpi"><div className="k">Occupancy {fd(kday)}</div><div className="v">{Math.round((100 * k.booked) / Math.max(1, k.total - k.ooo))}%</div><div className="s">{k.booked} of {k.total - k.ooo} sellable</div></div>
          <div className="kpi"><div className="k">Available tonight</div><div className="v">{k.avail}</div><div className="s">{k.total} rooms in view</div></div>
          <div className="kpi"><div className="k">Arrivals / departures</div><div className="v">{k.arrivals} / {k.departures}</div><div className="s">{fdy(kday)}</div></div>
          <div className="kpi"><div className="k">Out of order</div><div className="v">{k.ooo}</div><div className="s">rooms tonight</div></div>
          <div className="kpi"><div className="k">Room revenue</div><div className="v">{pk(revenue / 1000)}k</div><div className="s">{span} days on the books</div></div>
        </div>
      )}

      <div className="wrap">
        <div className="card">
          <div className="card-h">
            <span className="card-t">{view === 'type' ? 'Rooms available by type' : 'Tape chart by room'}</span>
            <div className="legend">{view === 'type'
              ? <><span><i className="h-hi" />Plenty</span><span><i className="h-lo" />Few</span><span><i className="h-zero" />Sold out</span><span><i className="h-neg" />Overbooked</span><span><i style={{ background: '#be123c' }} />SS</span><span><i style={{ background: '#7c3aed' }} />CTA/CTD</span><span><i style={{ background: '#0f172a' }} />Min stay</span></>
              : <><span><i className="st cf" />Confirmed</span><span><i className="st tn" />Tentative</span><span><i className="st ih" />In house</span><span><i className="st co" />Checked out</span><span><i style={{ background: '#cbd5e1' }} />Out of order</span></>}</div>
          </div>
          <div className="scroll" aria-live="polite">{grid ? (view === 'type' ? typeGrid() : roomGrid()) : <div className="card-b muted">Loading…</div>}</div>
          <div className="card-b muted" style={{ borderTop: '1px solid #e2e8f0', padding: '8px 14px' }}>
            Drag across cells (or click first night, then last night) to select a stay. Click a date for the day summary.{view === 'room' && ' Click a bar to see the booking or move the room.'}
          </div>
        </div>

        <div className="side">
          {panel.k === 'day' && grid && <DayPanel day={panel.day} grid={grid} types={types} tape={view === 'room' ? tape : null} />}
          {panel.k === 'sel' && range && selType && (
            <div className="card">
              <div className="card-h"><span className="card-t">Selected stay</span><button className="btn sm ghost" onClick={() => { setSel(null); setPanel({ k: 'day', day: bd }); }}>Clear</button></div>
              <div className="card-b stack">
                <dl className="kv">
                  <dt>Room type</dt><dd>{grid?.types.find((t) => t.id === selType)?.name}</dd>
                  {selRoom && <><dt>Room</dt><dd>{selRoom.number}</dd></>}
                  <dt>Arrival</dt><dd>{fdy(range.a)}</dd>
                  <dt>Departure</dt><dd>{fdy(range.b)}</dd>
                </dl>
                <div className="stack" style={{ gap: 6 }}>
                  {grid?.plans.map((p) => {
                    const nights: string[] = []; for (let d = range.a; d < range.b; d = addDays(d, 1)) nights.push(d);
                    const sum = nights.reduce((s, d) => s + (cell(selType, d)?.rates[p.id] || 0), 0);
                    return <button key={p.id} className={'plan' + (p.id === planId ? ' on' : '')} onClick={() => setPlanId(p.id)}>
                      <span><b>{p.name}</b><br /><span className="muted">{p.cancel_policy}</span></span><span className="p">{sum ? pk(sum) : '–'}<br /><span className="muted">room only</span></span></button>;
                  })}
                </div>
                <QuoteBox pid={pid} lines={[{ room_type_id: selType, rate_plan_id: planId, arrival: range.a, departure: range.b, adults: 2, room_id: selRoom?.id || null }]} />
                <div className="row2">
                  <button className="btn pri" disabled={!can('reservations.create')} onClick={book}>Book this stay</button>
                  {can('availability.edit') && sel?.kind === 'type' && <button className="btn" onClick={() => setEdit(true)}>Rates & restrictions</button>}
                  {can('rooms.outoforder') && selRoom && <OooButton pid={pid} room={selRoom} a={range.a} b={range.b} done={() => { setSel(null); load(); }} />}
                </div>
              </div>
            </div>
          )}
          {panel.k === 'bk' && panel.stay && <StayPanel pid={pid} stay={panel.stay} tape={tape!} canMove={can('reservations.modify')} done={() => { setPanel({ k: 'day', day: bd }); load(); }} />}
          {panel.k === 'bk' && panel.block && (
            <div className="card">
              <div className="card-h"><span className="card-t">Out of order</span></div>
              <div className="card-b stack">
                <dl className="kv"><dt>Room</dt><dd>{tape?.rooms.find((r) => r.id === panel.block.room_id)?.number}</dd>
                  <dt>From</dt><dd>{fdy(panel.block.start_date)}</dd><dt>Until</dt><dd>{fdy(panel.block.end_date)}</dd><dt>Reason</dt><dd>{panel.block.reason}</dd></dl>
                {can('rooms.outoforder') && <button className="btn" onClick={async () => {
                  try { await api(`/p/${pid}/room-blocks/${panel.block.id}`, { method: 'DELETE' }); toast('Room back in order', 'success'); setPanel({ k: 'day', day: bd }); load(); } catch (e: any) { toast(e.message, 'warn'); }
                }}>Put back in order</button>}
              </div>
            </div>
          )}
        </div>
      </div>
      {edit && range && sel && grid && <RestrictionsModal pid={pid} grid={grid} typeId={sel.key} planId={planId} a={range.a} last={addDays(range.b, -1)} close={(changed) => { setEdit(false); if (changed) load(); }} />}
    </div>
  );
}

function DayPanel({ day, grid, types, tape }: { day: string; grid: Grid; types: Grid['types']; tape: Tape | null }) {
  const unassigned = tape?.unassigned.filter((x) => x.arrival <= day && day < x.departure) || [];
  return (
    <div className="card">
      <div className="card-h"><span className="card-t">{dow(day)} {fdy(day)}</span></div>
      <div className="card-b stack">
        <table className="mini">
          <thead><tr><th>Type</th><th className="r">Free</th><th className="r">Arr</th><th className="r">Dep</th><th>Restrictions</th></tr></thead>
          <tbody>{types.map((t) => {
            const c = grid.cells[t.id][day]; const r = c.rx;
            const rx = [r.stop_sell && 'Stop-sell', r.cta && 'CTA', r.ctd && 'CTD', r.min_stay > 1 && 'Min ' + r.min_stay].filter(Boolean).join(', ');
            return <tr key={t.id}><td>{t.name}</td><td className="r"><b>{c.avail}</b>/{c.total}</td><td className="r">{c.arrivals}</td><td className="r">{c.departures}</td><td>{rx || '·'}</td></tr>;
          })}</tbody>
        </table>
        {tape && <div><b>Unassigned rooms tonight</b>{unassigned.length ? <table className="mini"><tbody>{unassigned.map((x) =>
          <tr key={x.line_id}><td><a href={`/reservations/${x.reservation_id}`}>{x.res_no}</a></td><td>{x.guest_name}</td><td>{grid.types.find((t) => t.id === x.room_type_id)?.code}</td></tr>)}</tbody></table>
          : <div className="muted">None</div>}</div>}
      </div>
    </div>
  );
}

function StayPanel({ pid, stay, tape, canMove, done }: { pid: number; stay: any; tape: Tape; canMove: boolean; done: () => void }) {
  const [to, setTo] = useState(0);
  const free = tape.rooms.filter((r) => r.room_type_id === stay.room_type_id && r.id !== stay.room_id &&
    !tape.stays.some((s) => s.room_id === r.id && s.arrival < stay.departure && stay.arrival < s.departure) &&
    !tape.blocks.some((b) => b.room_id === r.id && b.start_date < stay.departure && stay.arrival < b.end_date));
  const moveable = canMove && ['tentative', 'confirmed', 'in_house'].includes(stay.status);
  return (
    <div className="card">
      <div className="card-h"><span className="card-t">{stay.res_no}</span><span className={'st ' + STATUS[stay.status].cls}>{STATUS[stay.status].label}</span></div>
      <div className="card-b stack">
        <dl className="kv">
          <dt>Guest</dt><dd>{stay.guest_name}</dd>
          <dt>Stay</dt><dd>{fd(stay.arrival)} → {fd(stay.departure)}</dd>
          <dt>Room</dt><dd>{tape.rooms.find((r) => r.id === stay.room_id)?.number}</dd>
          <dt>Rate</dt><dd>{stay.plan_code}</dd>
          <dt>Guests</dt><dd>{stay.adults} adult{stay.adults > 1 ? 's' : ''}{stay.children ? `, ${stay.children} child` : ''}</dd>
          <dt>Source</dt><dd>{stay.source}</dd>
        </dl>
        {moveable && <div className="row2">
          <select className="inp" value={to} onChange={(e) => setTo(Number(e.target.value))} aria-label="Move to room">
            <option value={0}>Move to room…</option>{free.map((r) => <option key={r.id} value={r.id}>{r.number}</option>)}</select>
          <button className="btn" disabled={!to} onClick={async () => {
            try { await api(`/p/${pid}/reservations/${stay.reservation_id}/rooms/${stay.line_id}`, { method: 'PATCH', body: { room_id: to } }); toast('Room moved', 'success'); done(); }
            catch (e: any) { toast(e.message, 'warn'); }
          }}>Move</button>
        </div>}
        <Link className="btn pri" href={`/reservations/${stay.reservation_id}`}>Open reservation</Link>
      </div>
    </div>
  );
}

function OooButton({ pid, room, a, b, done }: { pid: number; room: any; a: string; b: string; done: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  return (
    <>
      <button className="btn" onClick={() => setOpen(true)}>Out of order</button>
      {open && <Modal title={`Room ${room.number} out of order`} onClose={() => setOpen(false)} foot={<>
        <button className="btn" onClick={() => setOpen(false)}>Close</button>
        <button className="btn pri" onClick={async () => {
          try { await api(`/p/${pid}/room-blocks`, { method: 'POST', body: { room_id: room.id, start_date: a, end_date: b, reason } }); toast('Room set out of order', 'success'); setOpen(false); done(); }
          catch (e: any) { setErr(e.message); }
        }}>Save</button></>}>
        <label>From<input className="inp" value={fdy(a)} readOnly /></label>
        <label>Until (back in order)<input className="inp" value={fdy(b)} readOnly /></label>
        <label className="full">Reason<input className="inp" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. AC repair" /></label>
        {err && <div className="err full">{err}</div>}
      </Modal>}
    </>
  );
}

function RestrictionsModal({ pid, grid, typeId, planId, a, last, close }: { pid: number; grid: Grid; typeId: number; planId: number; a: string; last: string; close: (changed: boolean) => void }) {
  const [types, setTypes] = useState<number[]>([typeId]);
  const [from, setFrom] = useState(a);
  const [to, setTo] = useState(last);
  const [ss, setSs] = useState(''); const [cta, setCta] = useState(''); const [ctd, setCtd] = useState('');
  const [ms, setMs] = useState('');
  const [plan, setPlan] = useState(planId);
  const [rate, setRate] = useState('');
  const [err, setErr] = useState('');
  const tri = (v: string) => (v === '' ? undefined : v === 'on');
  const save = async () => {
    setErr('');
    try {
      const rx: any = { room_type_ids: types, from, to, stop_sell: tri(ss), cta: tri(cta), ctd: tri(ctd), min_stay: ms ? Number(ms) : undefined };
      if (rx.stop_sell !== undefined || rx.cta !== undefined || rx.ctd !== undefined || rx.min_stay !== undefined)
        await api(`/p/${pid}/availability/restrictions`, { method: 'PUT', body: rx });
      if (rate !== '') await api(`/p/${pid}/availability/rates`, { method: 'PUT', body: { room_type_ids: types, from, to, rate_plan_id: plan, amount: rate === 'base' ? null : Number(rate) } });
      toast('Rates & restrictions saved', 'success'); close(true);
    } catch (e: any) { setErr(e.message); }
  };
  const Tri = ({ label, v, set }: { label: string; v: string; set: (s: string) => void }) => (
    <label>{label}<select className="inp" value={v} onChange={(e) => set(e.target.value)}><option value="">No change</option><option value="on">On</option><option value="off">Off</option></select></label>);
  return (
    <Modal title="Rates & restrictions" onClose={() => close(false)} foot={<><button className="btn" onClick={() => close(false)}>Cancel</button><button className="btn pri" onClick={save}>Save</button></>}>
      <label>From<input type="date" className="inp" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label>To (incl.)<input type="date" className="inp" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <div className="full"><span className="lbl">Room types</span><div className="row2">{grid.types.map((t) =>
        <label key={t.id} className="chk"><input type="checkbox" checked={types.includes(t.id)} onChange={(e) => setTypes(e.target.checked ? [...types, t.id] : types.filter((x) => x !== t.id))} />{t.name}</label>)}</div></div>
      <Tri label="Stop-sell" v={ss} set={setSs} />
      <Tri label="Closed to arrival" v={cta} set={setCta} />
      <Tri label="Closed to departure" v={ctd} set={setCtd} />
      <label>Min stay (nights)<input className="inp" type="number" min={1} max={30} value={ms} onChange={(e) => setMs(e.target.value)} placeholder="No change" /></label>
      <label>Rate plan<select className="inp" value={plan} onChange={(e) => setPlan(Number(e.target.value))}>{grid.plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>Nightly rate (PKR)<input className="inp" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="No change · or 'base'" /></label>
      <div className="full muted">Rate: type an amount to override, or <b>base</b> to go back to the plan&apos;s normal price.</div>
      {err && <div className="err full">{err}</div>}
    </Modal>
  );
}

