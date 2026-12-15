'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { rs, dmy } from '@/lib/fmt';
import { toast } from '@/lib/toast';
import { btn, field, label, thLight, Dialog, ErrBox, Empty } from '@/components/ui';

type Tab = 'property' | 'types' | 'rooms' | 'plans' | 'database';
const TABS: [Tab, string][] = [
  ['property', '1. Hotel Profile & Currency'],
  ['types', '2. Room Categories'],
  ['rooms', '3. Rooms'],
  ['plans', '4. Rate Plans & Tariffs'],
  ['database', '5. SQL Server & DB Link'],
];
const MEAL: Record<string, string> = { RO: 'Room only', BB: 'Bed & breakfast', HB: 'Half board', FB: 'Full board' };
const HK_TAG: Record<string, string> = {
  clean: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  inspected: 'bg-blue-50 text-[#1e3a8a] border-blue-200',
  dirty: 'bg-amber-50 text-amber-800 border-amber-200',
};

export default function MasterData() {
  const { pid, can, reload } = useSession();
  const edit = can('setup.edit');
  const [tab, setTab] = useState<Tab>('property');
  const [prop, setProp] = useState<any>(null);
  const [types, setTypes] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [form, setForm] = useState<{ kind: Tab; row: any } | null>(null);

  const load = useCallback(async () => {
    const [p, t, r, rp] = await Promise.all([api(`/p/${pid}`), api<any[]>(`/p/${pid}/room-types`), api<any[]>(`/p/${pid}/rooms`), api<any[]>(`/p/${pid}/rate-plans`)]);
    setProp(p); setTypes(t); setRooms(r); setPlans(rp);
  }, [pid]);
  useEffect(() => { load().catch((e) => toast(e.message, 'warn')); }, [load]);

  const save = async (kind: Tab, row: any) => {
    const base = { property: '', types: '/room-types', rooms: '/rooms', plans: '/rate-plans', database: '' }[kind];
    const isNew = !row.id && kind !== 'property';
    await api(`/p/${pid}${base}${!isNew && kind !== 'property' ? '/' + row.id : ''}`, { method: isNew ? 'POST' : 'PUT', body: row });
    toast(kind === 'property' ? 'Property configuration saved' : 'Saved', 'success'); setForm(null); await load(); if (kind === 'property') await reload();
  };

  return (
    <div className="space-y-3">
      <div className="bg-white border border-[#e2e8f0] rounded p-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {TABS.map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)}
              className={tab === k ? 'px-3 py-1.5 rounded text-xs font-semibold bg-[#1e3a8a] text-white' : 'px-3 py-1.5 rounded text-xs font-medium bg-[#f8fafc] text-slate-700 border border-[#e2e8f0] hover:bg-slate-100'}>{l}</button>))}
          <Link href="/rates" className="px-3 py-1.5 rounded text-xs font-medium bg-[#f8fafc] text-slate-700 border border-[#e2e8f0] hover:bg-slate-100">Rates & Restrictions ↗</Link>
        </div>
        <span className="text-[11px] text-slate-500 px-2">{edit ? 'Changes apply immediately across all modules & documents' : 'View only (no setup.edit right)'}</span>
      </div>

      {tab === 'property' && prop && <PropertyForm prop={prop} edit={edit} save={(r) => save('property', r)} />}

      {tab === 'types' && (
        <Panel title="Room Categories" sub="Room types sold at this property, with occupancy limits and colour on the tape chart."
          action={edit && <button className={btn.pri} onClick={() => setForm({ kind: 'types', row: { code: '', name: '', max_adults: 2, max_children: 1, max_occupancy: 3, color: '#2563eb', sort_order: types.length, active: true } })}>+ Add Category</button>}>
          <table className="w-full text-left compact-table">
            <thead className={thLight}><tr><th>Code</th><th>Category</th><th className="text-right">Rooms</th><th>Max Adults / Child / Total</th><th>Sort</th><th>Status</th></tr></thead>
            <tbody className="divide-y divide-[#e2e8f0]">
              {types.length === 0 && <Empty cols={6} text="No room categories yet" />}
              {types.map((t) => (
                <tr key={t.id} className={edit ? 'cursor-pointer hover:bg-slate-50' : ''} onClick={() => edit && setForm({ kind: 'types', row: { ...t } })}>
                  <td><span className="inline-flex items-center gap-2 font-mono font-bold"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: t.color }} />{t.code}</span></td>
                  <td className="font-semibold">{t.name}</td><td className="text-right font-mono">{t.room_count}</td>
                  <td className="font-mono">{t.max_adults} / {t.max_children} / {t.max_occupancy}</td><td className="font-mono">{t.sort_order}</td>
                  <td><Active on={t.active} /></td>
                </tr>))}
            </tbody>
          </table>
        </Panel>
      )}

      {tab === 'rooms' && (
        <Panel title="Rooms" sub={`${rooms.length} rooms. Inactive rooms are not sellable. Housekeeping status can also be changed on the Housekeeping tab.`}
          action={edit && <button className={btn.pri} onClick={() => setForm({ kind: 'rooms', row: { number: '', floor: '', room_type_id: types[0]?.id, hk_status: 'clean', active: true } })}>+ Add Room</button>}>
          <div className="max-h-[calc(100vh-260px)] overflow-auto">
            <table className="w-full text-left compact-table">
              <thead className={thLight + ' sticky top-0'}><tr><th>Room</th><th>Category</th><th>Floor</th><th>Housekeeping</th><th>Status</th></tr></thead>
              <tbody className="divide-y divide-[#e2e8f0]">
                {rooms.length === 0 && <Empty cols={5} text="No rooms yet" />}
                {rooms.map((r) => (
                  <tr key={r.id} className={edit ? 'cursor-pointer hover:bg-slate-50' : ''} onClick={() => edit && setForm({ kind: 'rooms', row: { ...r } })}>
                    <td className="font-mono font-bold">{r.number}</td><td>{r.type_name}</td><td className="font-mono">{r.floor}</td>
                    <td><span className={`px-2 py-0.5 rounded border text-[10px] font-bold uppercase ${HK_TAG[r.hk_status] || ''}`}>{r.hk_status}</span></td>
                    <td><Active on={r.active} /></td>
                  </tr>))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {tab === 'plans' && (
        <Panel title="Rate Plans & Tariffs" sub="Base nightly tariff per category (weekday / weekend Fri–Sat). Date-wise changes and restrictions are set on Rates & Restrictions."
          action={edit && <button className={btn.pri} onClick={() => setForm({ kind: 'plans', row: { code: '', name: '', meal_plan: 'RO', cancel_policy: 'Free cancel 48h', refundable: true, active: true, sort_order: plans.length, prices: [] } })}>+ Add Rate Plan</button>}>
          <div className="overflow-x-auto">
            <table className="w-full text-left compact-table">
              <thead className={thLight}><tr><th>Plan</th><th>Meal</th><th>Cancellation Policy</th>{types.map((t) => <th key={t.id} className="text-right">{t.code}</th>)}</tr></thead>
              <tbody className="divide-y divide-[#e2e8f0]">
                {plans.length === 0 && <Empty cols={3 + types.length} text="No rate plans yet" />}
                {plans.map((p) => (
                  <tr key={p.id} className={edit ? 'cursor-pointer hover:bg-slate-50' : ''} onClick={() => edit && setForm({ kind: 'plans', row: { ...p } })}>
                    <td><span className="font-mono font-bold text-[#1e3a8a]">{p.code}</span> <span className="font-semibold">{p.name}</span>{!p.active && <span className="ml-1 text-[10px] text-rose-600 font-bold">INACTIVE</span>}</td>
                    <td>{MEAL[p.meal_plan] || p.meal_plan}</td><td className="text-slate-600">{p.cancel_policy}{!p.refundable && ' · Non-refundable'}</td>
                    {types.map((t) => { const x = p.prices.find((y: any) => y.room_type_id === t.id);
                      return <td key={t.id} className="text-right font-mono whitespace-nowrap">{x ? <>{rs(x.weekday_rate)}<span className="text-slate-400"> / {rs(x.weekend_rate)}</span></> : '–'}</td>; })}
                  </tr>))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {tab === 'database' && <DbPanel prop={prop} counts={{ 'Room categories': types.length, Rooms: rooms.length, 'Rate plans': plans.length }} />}

      {form && <EditForm kind={form.kind} row={form.row} types={types} close={() => setForm(null)} save={save} />}
    </div>
  );
}

function Panel({ title, sub, action, children }: { title: string; sub: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="bg-white border border-[#e2e8f0] rounded p-4 space-y-3">
      <div className="border-b border-[#e2e8f0] pb-2 flex flex-wrap items-end justify-between gap-2">
        <div><h2 className="text-sm font-bold text-[#0f172a]">{title}</h2><p className="text-[11px] text-slate-500">{sub}</p></div>{action}
      </div>
      {children}
    </div>
  );
}

function Active({ on }: { on: boolean }) {
  return on ? <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">ACTIVE</span>
    : <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500 border border-slate-200 text-[10px] font-bold">INACTIVE</span>;
}

function PropertyForm({ prop, edit, save }: { prop: any; edit: boolean; save: (r: any) => Promise<void> }) {
  const [r, setR] = useState(() => ({ name: prop.name, city: prop.city, sc: +(prop.service_rate * 100).toFixed(2), tax: +(prop.tax_rate * 100).toFixed(2), business_date: prop.business_date }));
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { await save({ name: r.name, city: r.city, service_rate: Number(r.sc) / 100, tax_rate: Number(r.tax) / 100, business_date: r.business_date }); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  const inp = 'w-full border border-[#e2e8f0] rounded px-2.5 py-1.5 disabled:bg-slate-50';
  return (
    <div className="bg-white border border-[#e2e8f0] rounded p-4">
      <form onSubmit={submit} className="max-w-3xl space-y-4">
        <div className="border-b border-[#e2e8f0] pb-2">
          <h2 className="text-sm font-bold text-[#0f172a]">Property Identity, Currency & Tax Configuration</h2>
          <p className="text-[11px] text-slate-500">Hotel name, city, billing currency, service charge, sales tax and business date used by reservations and estimates.</p>
        </div>
        <fieldset disabled={!edit} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div><label className="block font-semibold text-slate-700 mb-1">Hotel / Property Name *</label><input required className={inp + ' font-medium'} value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} /></div>
          <div><label className="block font-semibold text-slate-700 mb-1">Active System Currency *</label>
            <select className={inp + ' font-mono font-semibold bg-white'} value={prop.currency} disabled><option value={prop.currency}>{prop.currency === 'PKR' ? 'PKR — Pakistani Rupee (Rs.)' : prop.currency}</option></select></div>
          <div className="sm:col-span-2"><label className="block font-semibold text-slate-700 mb-1">City *</label><input required className={inp} value={r.city} onChange={(e) => setR({ ...r, city: e.target.value })} /></div>
          <div><label className="block font-semibold text-slate-700 mb-1">Property Code</label><input className={inp + ' font-mono'} value={prop.code} disabled /></div>
          <div><label className="block font-semibold text-slate-700 mb-1">Business Date</label><input type="date" required className={inp + ' font-mono'} value={r.business_date} onChange={(e) => setR({ ...r, business_date: e.target.value })} /></div>
          <div><label className="block font-semibold text-slate-700 mb-1">Service Charge % (on room)</label><input type="number" step="0.01" min="0" className={inp + ' font-mono'} value={r.sc} onChange={(e) => setR({ ...r, sc: e.target.value as any })} /></div>
          <div><label className="block font-semibold text-slate-700 mb-1">Sales Tax % (on room + service charge)</label><input type="number" step="0.01" min="0" className={inp + ' font-mono'} value={r.tax} onChange={(e) => setR({ ...r, tax: e.target.value as any })} /></div>
        </fieldset>
        <ErrBox msg={err} />
        {edit && <div className="pt-2"><button className="bg-[#1e3a8a] hover:bg-blue-800 text-white px-4 py-1.5 rounded text-xs font-semibold disabled:opacity-50" disabled={busy}>{busy ? 'Saving…' : 'Save Property Configuration'}</button></div>}
      </form>
    </div>
  );
}

function DbPanel({ prop, counts }: { prop: any; counts: Record<string, number> }) {
  const [ok, setOk] = useState<boolean | null>(null);
  const test = useCallback(() => { fetch('/api/health').then((r) => setOk(r.ok)).catch(() => setOk(false)); }, []);
  useEffect(() => { test(); }, [test]);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      <div className="lg:col-span-6 bg-white border border-[#e2e8f0] rounded p-4 space-y-3 text-xs">
        <div className="flex items-center justify-between border-b border-[#e2e8f0] pb-2">
          <div><h3 className="text-sm font-bold text-[#0f172a]">SQL Server / .NET API Link</h3>
            <p className="text-[11px] text-slate-500">This screen talks to the ASP.NET Core API, which stores everything in SQL Server.</p></div>
          <span className={`px-2.5 py-0.5 rounded border font-mono text-[10px] font-bold ${ok ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : ok === false ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-slate-50 text-slate-500 border-slate-200'}`}>{ok ? 'CONNECTED' : ok === false ? 'OFFLINE' : 'CHECKING'}</span>
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <div><span className={label}>Database Engine</span><div className={field + ' flex items-center font-mono bg-slate-50'}>Microsoft SQL Server</div></div>
          <div><span className={label}>API Endpoint</span><div className={field + ' flex items-center font-mono bg-slate-50'}>/api → .NET 10 API</div></div>
          <div className="col-span-2 text-[11px] text-slate-500">The connection string is set on the server (appsettings.json or the <span className="font-mono">ConnectionStrings__Pms</span> environment variable), not from the browser.</div>
        </div>
        <button type="button" onClick={test} className="bg-[#1e3a8a] hover:bg-blue-800 text-white px-4 py-1.5 rounded font-semibold">Test Connection</button>
      </div>
      <div className="lg:col-span-6 bg-white border border-[#e2e8f0] rounded p-4 space-y-3 text-xs">
        <div className="border-b border-[#e2e8f0] pb-2"><h3 className="text-sm font-bold text-[#0f172a]">Master Record Counts</h3>
          <p className="text-[11px] text-slate-500">{prop ? `${prop.name} · business date ${dmy(prop.business_date)}` : ''}</p></div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono">
          {Object.entries(counts).map(([k, v]) => (
            <div key={k} className="border border-[#e2e8f0] rounded p-2 bg-[#f8fafc]"><div className="text-[10px] text-slate-500 uppercase">{k}</div><div className="text-base font-bold text-[#0f172a]">{v}</div></div>))}
        </div>
      </div>
    </div>
  );
}

function EditForm({ kind, row, types, close, save }: { kind: Tab; row: any; types: any[]; close: () => void; save: (k: Tab, r: any) => Promise<void> }) {
  const [r, setR] = useState<any>(() => kind === 'plans'
    ? { ...row, prices: types.map((t) => row.prices.find((p: any) => p.room_type_id === t.id) || { room_type_id: t.id, weekday_rate: '', weekend_rate: '', extra_adult: 0 }) }
    : row);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const f = (k: string, l: string, type = 'text', extra: any = {}) => (
    <div><label className={label}>{l}</label><input className={field + (type === 'color' ? ' p-1' : '')} type={type} value={r[k] ?? ''} onChange={(e) => setR({ ...r, [k]: type === 'number' ? Number(e.target.value) : e.target.value })} {...extra} /></div>);
  const chk = (k: string, l: string) => (
    <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 self-end h-9"><input type="checkbox" checked={!!r[k]} onChange={(e) => setR({ ...r, [k]: e.target.checked })} /> {l}</label>);
  const go = async () => {
    setErr(''); setBusy(true);
    try {
      const body = kind === 'plans' ? { ...r, prices: r.prices.filter((p: any) => p.weekday_rate !== '' && p.weekday_rate !== null) } : r;
      await save(kind, body);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const title = { property: 'Property', types: 'Room Category', rooms: 'Room', plans: 'Rate Plan', database: '' }[kind];
  return (
    <Dialog title={(row.id ? 'Edit ' : 'Add ') + title} onClose={close} width={kind === 'plans' ? 'max-w-3xl' : 'max-w-lg'}>
      <div className="p-4 grid grid-cols-2 gap-3">
        {kind === 'types' && <>{f('code', 'Code', 'text', { disabled: !!row.id })}{f('name', 'Category Name')}{f('max_adults', 'Max Adults', 'number')}{f('max_children', 'Max Children', 'number')}{f('max_occupancy', 'Max Persons', 'number')}{f('sort_order', 'Sort Order', 'number')}{f('color', 'Tape Chart Colour', 'color')}{chk('active', 'Active')}</>}
        {kind === 'rooms' && <>{f('number', 'Room Number')}{f('floor', 'Floor')}
          <div><label className={label}>Category</label><select className={field} value={r.room_type_id} onChange={(e) => setR({ ...r, room_type_id: Number(e.target.value) })}>{types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
          <div><label className={label}>Housekeeping</label><select className={field} value={r.hk_status} onChange={(e) => setR({ ...r, hk_status: e.target.value })}><option value="clean">Clean</option><option value="dirty">Dirty</option><option value="inspected">Inspected</option></select></div>
          {chk('active', 'Active (sellable)')}</>}
        {kind === 'plans' && <>{f('code', 'Code', 'text', { disabled: !!row.id })}{f('name', 'Plan Name')}
          <div><label className={label}>Meal Plan</label><select className={field} value={r.meal_plan} onChange={(e) => setR({ ...r, meal_plan: e.target.value })}>{Object.entries(MEAL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          {f('cancel_policy', 'Cancellation Policy')}
          <div className="flex gap-6 col-span-2">{chk('refundable', 'Refundable')}{chk('active', 'Active')}</div>
          <div className="col-span-2 border border-[#e2e8f0] rounded overflow-hidden">
            <table className="w-full text-left compact-table"><thead className={thLight}><tr><th>Category</th><th>Weekday</th><th>Weekend (Fri–Sat)</th><th>Extra Adult</th></tr></thead><tbody className="divide-y divide-[#e2e8f0]">
              {r.prices.map((p: any, i: number) => {
                const set = (k: string, v: string) => setR({ ...r, prices: r.prices.map((x: any, j: number) => (j === i ? { ...x, [k]: v } : x)) });
                return <tr key={p.room_type_id}><td className="font-semibold">{types.find((t) => t.id === p.room_type_id)?.name}</td>
                  {['weekday_rate', 'weekend_rate', 'extra_adult'].map((k) => <td key={k}><input className={field + ' h-8 font-mono w-28'} inputMode="numeric" value={p[k]} onChange={(e) => set(k, e.target.value)} /></td>)}</tr>;
              })}
            </tbody></table>
          </div></>}
        <div className="col-span-2"><ErrBox msg={err} /></div>
      </div>
      <div className="px-4 py-3 border-t border-[#e2e8f0] bg-[#f8fafc] flex justify-end gap-2">
        <button className={btn.sec} onClick={close}>Cancel</button><button className={btn.pri} onClick={go} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </Dialog>
  );
}
