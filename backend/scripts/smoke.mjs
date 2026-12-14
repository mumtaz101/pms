// End-to-end API check against a running backend with demo data.
// Usage: API=http://localhost:4000 node scripts/smoke.mjs
const API = process.env.API || 'http://localhost:4000';
let pass = 0;
const ok = (c, m) => { if (!c) { console.error('FAIL:', m); process.exit(1); } pass++; console.log('ok -', m); };
async function call(method, path, token, body) {
  const r = await fetch(API + '/api' + path, {
    method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => null);
  return { status: r.status, body: j };
}
const login = async (email) => (await call('POST', '/auth/login', null, { email, password: 'demo123' })).body;

const bad = await call('POST', '/auth/login', null, { email: 'admin@demohotel.pk', password: 'x' });
ok(bad.status === 401, 'wrong password rejected');
const admin = await login('admin@demohotel.pk');
ok(admin.token && admin.user.properties.length === 2, 'admin sees 2 properties');
const T = admin.token;
const P = admin.user.properties[0];
const bd = P.business_date;
const add = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

const g = (await call('GET', `/p/${P.id}/availability?from=${bd}&days=14`, T)).body;
ok(g.days.length === 14 && g.types.length === 4 && g.plans.length === 4, 'availability grid shape');
const dk = g.types.find((t) => t.code === 'DK'), bar = g.plans.find((p) => p.code === 'BAR');
const c0 = g.cells[dk.id][bd];
ok(c0.total === 20 && c0.avail === c0.total - c0.ooo - c0.booked, 'availability counts add up');

const tc = (await call('GET', `/p/${P.id}/tape-chart?from=${bd}&days=14`, T)).body;
ok(tc.rooms.length === 48 && tc.stays.length > 0, 'tape chart has rooms and stays');

// find a DK room free for 2 nights starting in 25 days
const arr = add(bd, 25), dep = add(bd, 27);
const tc2 = (await call('GET', `/p/${P.id}/tape-chart?from=${arr}&days=2`, T)).body;
const freeRoom = tc2.rooms.find((r) => r.room_type_id === dk.id && !tc2.stays.some((s) => s.room_id === r.id) && !tc2.blocks.some((b) => b.room_id === r.id));
const line = { room_type_id: dk.id, rate_plan_id: bar.id, arrival: arr, departure: dep, adults: 2, room_id: freeRoom?.id };
const q = (await call('POST', `/p/${P.id}/reservations/quote`, T, { lines: [line] })).body;
ok(q.lines[0].nights.length === 2, 'quote prices 2 nights');
ok(Math.abs(q.service - q.room_total * 0.1) < 0.02 && Math.abs(q.tax - (q.room_total + q.service) * 0.16) < 0.02, 'SC 10% and tax 16% on room+SC');

const cr = await call('POST', `/p/${P.id}/reservations`, T, { guest_name: 'Smoke Test', phone: '0300', source: 'Direct', lines: [line] });
ok(cr.status === 201 && cr.body.res_no.startsWith('R-'), 'reservation created ' + cr.body.res_no + (cr.status !== 201 ? JSON.stringify(cr.body) : ''));
const id = cr.body.id;

const clash = await call('POST', `/p/${P.id}/reservations/quote`, T, { lines: [line] });
ok(clash.body.issues.some((i) => i.level === 'block' && /taken/.test(i.msg)), 'same room cannot be sold twice');

const mod = await call('PUT', `/p/${P.id}/reservations/${id}`, T, { guest_name: 'Smoke Test', lines: [{ ...line, departure: add(bd, 28) }] });
ok(mod.status === 200 && mod.body.departure === add(bd, 28), 'modify extends stay (own room does not block itself)');

const detail = (await call('GET', `/p/${P.id}/reservations/${id}`, T)).body;
ok(detail.lines[0].nights.length === 3 && detail.history.length === 2, 'detail has 3 nights and history');

// min stay restriction at bd+10 (seeded) -> 1-night booking needs override
const ms = await call('POST', `/p/${P.id}/reservations/quote`, T, { lines: [{ room_type_id: dk.id, rate_plan_id: bar.id, arrival: add(bd, 10), departure: add(bd, 11) }] });
ok(ms.body.issues.some((i) => i.level === 'override' && /minimum stay/.test(i.msg)), 'min stay restriction found');

const sara = await login('sara@demohotel.pk');
const sc = await call('POST', `/p/${P.id}/reservations/${id}/cancel`, sara.token, { type: 'free', reason: 'x' });
ok(sc.status === 403, 'front office cannot cancel (RBAC)');
const other = await call('GET', `/p/${admin.user.properties[1].id}/availability?from=${bd}&days=7`, sara.token);
ok(other.status === 403, 'front office has no access to Islamabad (multi-property)');
const sover = await call('POST', `/p/${P.id}/reservations`, sara.token, { guest_name: 'X', override: true, lines: [{ room_type_id: dk.id, rate_plan_id: bar.id, arrival: add(bd, 10), departure: add(bd, 11) }] });
ok(sover.status === 403, 'front office cannot override restrictions');

const can = await call('POST', `/p/${P.id}/reservations/${id}/cancel`, T, { type: 'late', reason: 'Guest changed plans' });
ok(can.status === 201 && can.body.status === 'cancelled' && can.body.cancel_fee > 0, 'late cancel charges first night ' + can.body.cancel_fee);
const after = (await call('POST', `/p/${P.id}/reservations/quote`, T, { lines: [line] })).body;
ok(!after.issues.some((i) => /taken/.test(i.msg)), 'room is free again after cancel');

const rx = await call('PUT', `/p/${P.id}/availability/restrictions`, T, { room_type_ids: [dk.id], from: add(bd, 40), to: add(bd, 41), stop_sell: true });
ok(rx.status === 200 && rx.body.updated === 2, 'stop-sell set');
const g2 = (await call('GET', `/p/${P.id}/availability?from=${add(bd, 40)}&days=2`, T)).body;
ok(g2.cells[dk.id][add(bd, 40)].rx.stop_sell === true, 'stop-sell shows in grid');
await call('PUT', `/p/${P.id}/availability/restrictions`, T, { room_type_ids: [dk.id], from: add(bd, 40), to: add(bd, 41), stop_sell: false });
const rt = await call('PUT', `/p/${P.id}/availability/rates`, T, { rate_plan_id: bar.id, room_type_ids: [dk.id], from: add(bd, 40), to: add(bd, 40), amount: 25000 });
const g3 = (await call('GET', `/p/${P.id}/availability?from=${add(bd, 40)}&days=1`, T)).body;
ok(rt.status === 200 && g3.cells[dk.id][add(bd, 40)].rates[bar.id] === 25000, 'rate override shows in grid');
await call('PUT', `/p/${P.id}/availability/rates`, T, { rate_plan_id: bar.id, room_type_ids: [dk.id], from: add(bd, 40), to: add(bd, 40), amount: null });

console.log(`\nAll ${pass} checks passed`);
