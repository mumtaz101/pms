'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { pk } from '@/lib/fmt';
import { toast } from '@/lib/toast';
import { Modal } from '@/components/Modal';

type Tab = 'property' | 'types' | 'rooms' | 'plans';

export default function Setup() {
  const { pid, can, reload } = useSession();
  const edit = can('setup.edit');
  const [tab, setTab] = useState<Tab>('types');
  const [prop, setProp] = useState<any>(null);
  const [types, setTypes] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [form, setForm] = useState<{ kind: Tab; row: any } | null>(null);

  const load = useCallback(async () => {
    const [p, t, r, rp] = await Promise.all([api(`/p/${pid}`), api(`/p/${pid}/room-types`), api(`/p/${pid}/rooms`), api(`/p/${pid}/rate-plans`)]);
    setProp(p); setTypes(t); setRooms(r); setPlans(rp);
  }, [pid]);
  useEffect(() => { load().catch((e) => toast(e.message)); }, [load]);

  const save = async (kind: Tab, row: any) => {
    const base = { property: '', types: '/room-types', rooms: '/rooms', plans: '/rate-plans' }[kind];
    const isNew = !row.id && kind !== 'property';
    await api(`/p/${pid}${base}${!isNew && kind !== 'property' ? '/' + row.id : ''}`, { method: isNew ? 'POST' : 'PUT', body: row });
    toast('Saved'); setForm(null); await load(); if (kind === 'property') await reload();
  };

  return (
    <>
      <div className="ptitle"><h1>Property setup</h1>{!edit && <span className="muted">View only</span>}</div>
      <div className="tabs">{([['property', 'Property'], ['types', 'Room types'], ['rooms', 'Rooms'], ['plans', 'Rate plans & prices']] as const).map(([k, l]) =>
        <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>

      {tab === 'property' && prop && (
        <div className="card"><div className="card-b">
          <dl className="kv">
            <dt>Code</dt><dd>{prop.code}</dd><dt>Name</dt><dd>{prop.name}</dd><dt>City</dt><dd>{prop.city}</dd>
            <dt>Currency</dt><dd>{prop.currency}</dd><dt>Service charge</dt><dd>{prop.service_rate * 100}%</dd>
            <dt>Sales tax</dt><dd>{prop.tax_rate * 100}% (on room + service charge)</dd><dt>Business date</dt><dd>{prop.business_date}</dd>
          </dl>
          {edit && <button className="btn" style={{ marginTop: 12 }} onClick={() => setForm({ kind: 'property', row: { ...prop } })}>Edit</button>}
        </div></div>
      )}

      {tab === 'types' && (
        <div className="card">
          <div className="card-h"><span className="card-t">{types.length} room types</span>{edit && <button className="btn sm pri" onClick={() => setForm({ kind: 'types', row: { code: '', name: '', max_adults: 2, max_children: 1, max_occupancy: 3, color: '#2563eb', sort_order: types.length, active: true } })}>+ Add</button>}</div>
          <table className="tbl"><thead><tr><th>Code</th><th>Name</th><th className="r">Rooms</th><th>Max adults / children / total</th><th>Active</th></tr></thead>
            <tbody>{types.map((t) => <tr key={t.id} className={edit ? 'click' : ''} onClick={() => edit && setForm({ kind: 'types', row: { ...t } })}>
              <td><span className="tname"><span className="dot" style={{ background: t.color }} />{t.code}</span></td><td>{t.name}</td><td className="r">{t.room_count}</td>
              <td>{t.max_adults} / {t.max_children} / {t.max_occupancy}</td><td>{t.active ? 'Yes' : 'No'}</td></tr>)}</tbody></table>
        </div>
      )}

      {tab === 'rooms' && (
        <div className="card">
          <div className="card-h"><span className="card-t">{rooms.length} rooms</span>{edit && <button className="btn sm pri" onClick={() => setForm({ kind: 'rooms', row: { number: '', floor: '', room_type_id: types[0]?.id, hk_status: 'clean', active: true } })}>+ Add</button>}</div>
          <div style={{ maxHeight: 'calc(100vh - 240px)', overflow: 'auto' }}>
            <table className="tbl"><thead><tr><th>Room</th><th>Type</th><th>Floor</th><th>Housekeeping</th><th>Active</th></tr></thead>
              <tbody>{rooms.map((r) => <tr key={r.id} className={edit ? 'click' : ''} onClick={() => edit && setForm({ kind: 'rooms', row: { ...r } })}>
                <td><b>{r.number}</b></td><td>{r.type_name}</td><td>{r.floor}</td><td>{r.hk_status}</td><td>{r.active ? 'Yes' : 'No'}</td></tr>)}</tbody></table>
          </div>
        </div>
      )}

      {tab === 'plans' && (
        <div className="card">
          <div className="card-h"><span className="card-t">Rate plans · base nightly price (weekday / weekend Fri–Sat)</span>{edit && <button className="btn sm pri" onClick={() => setForm({ kind: 'plans', row: { code: '', name: '', meal_plan: 'RO', cancel_policy: 'Free cancel 48h', refundable: true, active: true, sort_order: plans.length, prices: [] } })}>+ Add</button>}</div>
          <div style={{ overflow: 'auto' }}>
            <table className="tbl"><thead><tr><th>Plan</th><th>Meal</th><th>Policy</th>{types.map((t) => <th key={t.id} className="r">{t.code}</th>)}</tr></thead>
              <tbody>{plans.map((p) => <tr key={p.id} className={edit ? 'click' : ''} onClick={() => edit && setForm({ kind: 'plans', row: { ...p } })}>
                <td><b>{p.code}</b> · {p.name}{!p.active && ' (inactive)'}</td><td>{p.meal_plan}</td><td>{p.cancel_policy}</td>
                {types.map((t) => { const x = p.prices.find((y: any) => y.room_type_id === t.id); return <td key={t.id} className="r">{x ? `${pk(x.weekday_rate)} / ${pk(x.weekend_rate)}` : '–'}</td>; })}</tr>)}</tbody></table>
          </div>
          <div className="card-b muted">Date-wise rate changes are done on the Availability screen (select dates → Rates & restrictions).</div>
        </div>
      )}

      {form && <EditForm kind={form.kind} row={form.row} types={types} close={() => setForm(null)} save={save} />}
    </>
  );
}

function EditForm({ kind, row, types, close, save }: { kind: Tab; row: any; types: any[]; close: () => void; save: (k: Tab, r: any) => Promise<void> }) {
  const [r, setR] = useState<any>(() => kind === 'plans'
    ? { ...row, prices: types.map((t) => row.prices.find((p: any) => p.room_type_id === t.id) || { room_type_id: t.id, weekday_rate: '', weekend_rate: '', extra_adult: 0 }) }
    : row);
  const [err, setErr] = useState('');
  const f = (k: string, label: string, type = 'text', extra: any = {}) => (
    <label>{label}<input className="inp" type={type} value={r[k] ?? ''} onChange={(e) => setR({ ...r, [k]: type === 'number' ? Number(e.target.value) : e.target.value })} {...extra} /></label>);
  const go = async () => {
    try {
      const body = kind === 'plans' ? { ...r, prices: r.prices.filter((p: any) => p.weekday_rate !== '' && p.weekday_rate !== null) } : r;
      await save(kind, body);
    } catch (e: any) { setErr(e.message); }
  };
  const title = { property: 'Property', types: 'Room type', rooms: 'Room', plans: 'Rate plan' }[kind];
  return (
    <Modal title={(row.id ? 'Edit ' : 'Add ') + title} onClose={close} wide={kind === 'plans'} foot={<><button className="btn" onClick={close}>Cancel</button><button className="btn pri" onClick={go}>Save</button></>}>
      {kind === 'property' && <>{f('name', 'Name')}{f('city', 'City')}{f('service_rate', 'Service charge (0.10 = 10%)', 'number', { step: 0.01 })}{f('tax_rate', 'Sales tax (0.16 = 16%)', 'number', { step: 0.01 })}{f('business_date', 'Business date', 'date')}</>}
      {kind === 'types' && <>{f('code', 'Code', 'text', { disabled: !!row.id })}{f('name', 'Name')}{f('max_adults', 'Max adults', 'number')}{f('max_children', 'Max children', 'number')}{f('max_occupancy', 'Max persons', 'number')}{f('color', 'Colour', 'color')}{f('sort_order', 'Sort order', 'number')}
        <label className="chk"><input type="checkbox" checked={r.active} onChange={(e) => setR({ ...r, active: e.target.checked })} /> Active</label></>}
      {kind === 'rooms' && <>{f('number', 'Room number')}{f('floor', 'Floor')}
        <label>Room type<select className="inp" value={r.room_type_id} onChange={(e) => setR({ ...r, room_type_id: Number(e.target.value) })}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Housekeeping<select className="inp" value={r.hk_status} onChange={(e) => setR({ ...r, hk_status: e.target.value })}><option>clean</option><option>dirty</option><option>inspected</option></select></label>
        <label className="chk"><input type="checkbox" checked={r.active} onChange={(e) => setR({ ...r, active: e.target.checked })} /> Active (sellable)</label></>}
      {kind === 'plans' && <>{f('code', 'Code', 'text', { disabled: !!row.id })}{f('name', 'Name')}
        <label>Meal plan<select className="inp" value={r.meal_plan} onChange={(e) => setR({ ...r, meal_plan: e.target.value })}><option value="RO">Room only</option><option value="BB">Bed & breakfast</option><option value="HB">Half board</option><option value="FB">Full board</option></select></label>
        {f('cancel_policy', 'Cancellation policy')}
        <label className="chk"><input type="checkbox" checked={r.refundable} onChange={(e) => setR({ ...r, refundable: e.target.checked })} /> Refundable</label>
        <label className="chk"><input type="checkbox" checked={r.active} onChange={(e) => setR({ ...r, active: e.target.checked })} /> Active</label>
        <table className="tbl full"><thead><tr><th>Room type</th><th>Weekday</th><th>Weekend</th><th>Extra adult</th></tr></thead><tbody>
          {r.prices.map((p: any, i: number) => { const set = (k: string, v: string) => setR({ ...r, prices: r.prices.map((x: any, j: number) => (j === i ? { ...x, [k]: v } : x)) });
            return <tr key={p.room_type_id}><td>{types.find((t) => t.id === p.room_type_id)?.name}</td>
              {['weekday_rate', 'weekend_rate', 'extra_adult'].map((k) => <td key={k}><input className="inp" style={{ width: 110 }} value={p[k]} onChange={(e) => set(k, e.target.value)} /></td>)}</tr>; })}
        </tbody></table></>}
      {err && <div className="err full">{err}</div>}
    </Modal>
  );
}
