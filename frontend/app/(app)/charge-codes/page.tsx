'use client';
// Charge code master + outlets. Every posting uses a code from this list.
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSession } from '@/lib/session';
import { toast } from '@/lib/toast';
import { Modal } from '@/components/Modal';
import { Code, GROUPS } from '@/components/PostDialog';

const KIND: Record<string, string> = { charge: 'Charge', payment: 'Payment', reversal: 'Reversal' };

function CodeForm({ row, codes, isNew, onClose, onSave }: { row: Code; codes: Code[]; isNew: boolean; onClose: () => void; onSave: (c: Code) => Promise<void> }) {
  const [c, setC] = useState<Code>(row);
  const [err, setErr] = useState('');
  const set = (k: keyof Code, v: any) => setC({ ...c, [k]: v });
  const taxCodes = codes.filter((x) => x.grp === 'tax' && x.kind === 'charge' && x.code !== c.code);
  const taxes = c.taxes ? c.taxes.split(',') : [];
  const toggleTax = (t: string) => set('taxes', (taxes.includes(t) ? taxes.filter((x) => x !== t) : [...taxes, t]).sort().join(','));
  const save = async () => { try { await onSave(c); } catch (e: any) { setErr(e.message); } };
  return (
    <Modal title={isNew ? 'New charge code' : `Edit ${c.code} · ${row.name}`} onClose={onClose}
      foot={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn pri" onClick={save}>Save</button></>}>
      <label>Code<input className="inp" value={c.code} disabled={!isNew} maxLength={4} inputMode="numeric" onChange={(e) => set('code', e.target.value.replace(/\D/g, ''))} /></label>
      <label>Name<input className="inp" value={c.name} onChange={(e) => set('name', e.target.value)} /></label>
      <label>Group<select className="inp" value={c.grp} onChange={(e) => set('grp', e.target.value)}>{Object.entries(GROUPS).map(([k, g]) => <option key={k} value={k}>{g.n}</option>)}</select></label>
      <label>Type<select className="inp" value={c.kind} onChange={(e) => set('kind', e.target.value)}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {c.kind !== 'reversal' && <label>Reversal code<select className="inp" value={c.reversal_code || ''} onChange={(e) => set('reversal_code', e.target.value)}>
        <option value="">Select…</option>{codes.filter((x) => x.kind === 'reversal').map((x) => <option key={x.code} value={x.code}>{x.code} {x.name}</option>)}</select></label>}
      <label>GL account<input className="inp" value={c.gl} onChange={(e) => set('gl', e.target.value)} /></label>
      {c.grp === 'tax' && <label>Rate %<input className="inp" inputMode="decimal" value={c.rate} onChange={(e) => set('rate', e.target.value)} /></label>}
      {c.kind === 'charge' && c.grp !== 'tax' && <div className="full"><div className="lbl">Tax / service charge added on posting</div>
        <div className="row2">{taxCodes.map((t) => <label key={t.code} className="chk"><input type="checkbox" checked={taxes.includes(t.code)} onChange={() => toggleTax(t.code)} /> {t.code} {t.name} {t.rate}%</label>)}</div></div>}
      {c.kind === 'charge' && <label className="chk"><input type="checkbox" checked={c.outlet_required} onChange={(e) => set('outlet_required', e.target.checked)} /> Outlet required when posting</label>}
      <label className="chk"><input type="checkbox" checked={c.active} onChange={(e) => set('active', e.target.checked)} /> Active</label>
      {err && <div className="err full">{err}</div>}
    </Modal>
  );
}

export default function ChargeCodes() {
  const { pid, can } = useSession();
  const edit = can('chargecodes.edit');
  const [codes, setCodes] = useState<Code[]>([]);
  const [outlets, setOutlets] = useState<any[]>([]);
  const [tab, setTab] = useState('all');
  const [q, setQ] = useState('');
  const [form, setForm] = useState<{ row: Code; isNew: boolean } | null>(null);
  const [newOut, setNewOut] = useState('');
  const load = useCallback(async () => {
    const [c, o] = await Promise.all([api(`/p/${pid}/charge-codes`), api(`/p/${pid}/outlets`)]);
    setCodes(c); setOutlets(o);
  }, [pid]);
  useEffect(() => { load().catch((e) => toast(e.message)); }, [load]);

  const rows = codes.filter((c) => (tab === 'all' || c.grp === tab) && (!q || c.code.startsWith(q) || c.name.toLowerCase().includes(q.toLowerCase())));
  const save = async (c: Code, isNew: boolean) => {
    await api(`/p/${pid}/charge-codes${isNew ? '' : '/' + c.code}`, { method: isNew ? 'POST' : 'PUT', body: c });
    toast(`${c.code} ${c.name} saved`); setForm(null); await load();
  };
  const addOutlet = async () => {
    try { await api(`/p/${pid}/outlets`, { method: 'POST', body: { name: newOut } }); setNewOut(''); load(); } catch (e: any) { toast(e.message); }
  };
  const toggleOutlet = async (o: any) => {
    try { await api(`/p/${pid}/outlets/${o.id}`, { method: 'PATCH', body: { active: !o.active } }); load(); } catch (e: any) { toast(e.message); }
  };
  const blank: Code = { code: '', name: '', grp: tab === 'all' ? 'room' : tab, kind: 'charge', taxes: '', rate: 0, outlet_required: false, reversal_code: '', gl: '', active: true };

  return (
    <>
      <div className="ptitle"><h1>Charge codes &amp; outlets</h1>{!edit && <span className="muted">View only</span>}<span className="sp" />
        {edit && <button className="btn pri" onClick={() => setForm({ row: blank, isNew: true })}>+ New code</button>}</div>
      <div className="tabs">{[['all', 'All'], ...Object.entries(GROUPS).map(([k, g]) => [k, g.n])].map(([k, l]) =>
        <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
      <div className="cc-grid">
        <div className="card">
          <div className="card-h"><input className="inp" placeholder="Search code or name" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 280 }} aria-label="Search codes" /><span className="muted">{rows.length} codes</span></div>
          <div style={{ overflow: 'auto', maxHeight: 'calc(100vh - 230px)' }}>
            <table className="tbl">
              <thead><tr><th>Code</th><th>Name</th><th>Group</th><th>Type</th><th>Tax applies</th><th>Outlet</th><th>Reversal</th><th>GL</th><th /></tr></thead>
              <tbody>{rows.map((c) => (
                <tr key={c.code} className={c.active ? '' : 'off'}>
                  <td><b>{c.code}</b></td><td>{c.name}{c.grp === 'tax' && c.rate ? <span className="muted"> · {c.rate}%</span> : null}</td>
                  <td><i className="dot" style={{ background: GROUPS[c.grp]?.c }} /> {GROUPS[c.grp]?.n}</td>
                  <td><span className={'chip ' + (c.kind === 'reversal' ? 'c-rev' : c.kind === 'payment' ? 'c-pay' : 'c-ch')}>{KIND[c.kind]}</span></td>
                  <td>{c.taxes ? c.taxes.split(',').join(', ') : '–'}</td><td>{c.outlet_required ? 'Yes' : ''}</td><td>{c.reversal_code || ''}</td><td>{c.gl}</td>
                  <td>{edit && <button className="btn sm" onClick={() => setForm({ row: { ...c, reversal_code: c.reversal_code || '' }, isNew: false })}>Edit</button>}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </div>
        <div className="stack">
          <section className="card"><div className="card-h"><span className="card-t">Outlets</span></div>
            <div className="card-b stack"><span className="muted">F&amp;B codes (201–207) need an outlet when posting.</span>
              <table className="mini"><tbody>{outlets.map((o) => <tr key={o.id} className={o.active ? '' : 'off'}><td>{o.name}</td><td className="r">{edit && <button className="btn sm ghost" onClick={() => toggleOutlet(o)}>{o.active ? 'Disable' : 'Enable'}</button>}</td></tr>)}</tbody></table>
              {edit && <div className="row2"><input className="inp" placeholder="New outlet name" value={newOut} onChange={(e) => setNewOut(e.target.value)} style={{ flex: 1 }} /><button className="btn" onClick={addOutlet} disabled={!newOut.trim()}>Add</button></div>}
            </div></section>
          <section className="card"><div className="card-h"><span className="card-t">Reversal rules</span></div>
            <div className="card-b"><ul className="rules">
              <li>No Reverse button: type the reversal code in Post charges (199 Room, 299 F&amp;B, 399 Tax &amp; Service Charge, 499 Services, 599 Other, 699 Events, 999 Payment / Refund).</li>
              <li>Manager PIN and reason are required. Nothing is deleted; a minus line is added.</li>
              <li>The same GL as the original is reversed (contra).</li>
              <li>Linked tax and service charge reverse automatically, in the same ratio.</li>
              <li>Discount (907) is applied before service charge and tax.</li>
            </ul></div></section>
        </div>
      </div>
      {form && <CodeForm row={form.row} codes={codes} isNew={form.isNew} onClose={() => setForm(null)} onSave={(c) => save(c, form.isNew)} />}
    </>
  );
}
