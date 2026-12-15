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

// ---------------- Module 2: front desk, folio, reversals, house accounts, night audit ----------------
const counts = (await call('GET', `/p/${P.id}/frontdesk/counts`, T)).body;
ok(counts.business_date === bd && counts.in_house > 0, 'front desk counts (in house ' + counts.in_house + ')');
const ih = (await call('GET', `/p/${P.id}/frontdesk?tab=inhouse`, T)).body;
ok(ih.length > 0 && ih.every((r) => r.status === 'in_house' && r.folio_id), 'in-house list, every guest has a folio');
const codes = (await call('GET', `/p/${P.id}/charge-codes`, T)).body;
ok(['101', '199', '201', '299', '303', '399', '901', '906', '907', '999'].every((c) => codes.some((x) => x.code === c)), 'charge code list has 101…999');

// a room with nothing around today, made clean
const tc3 = (await call('GET', `/p/${P.id}/tape-chart?from=${add(bd, -1)}&days=4`, T)).body;
const room = tc3.rooms.find((r) => !tc3.stays.some((s) => s.room_id === r.id) && !tc3.blocks.some((b) => b.room_id === r.id));
ok(!!room, 'found a free room for today: ' + room?.number);
const plans = (await call('GET', `/p/${P.id}/availability?from=${bd}&days=1`, T)).body.plans;
await call('PATCH', `/p/${P.id}/rooms/${room.id}/hk`, T, { hk_status: 'dirty' });
const walk = await call('POST', `/p/${P.id}/reservations`, sara.token, {
  guest_name: 'Smoke Walk-in', source: 'Walk-in', override: false,
  lines: [{ room_type_id: room.room_type_id, rate_plan_id: plans.find((p) => p.code === 'BAR').id, arrival: bd, departure: add(bd, 2), adults: 2, room_id: room.id }],
});
ok(walk.status === 201, 'walk-in booked for today (front office)');
const wid = walk.body.id;
const det = (await call('GET', `/p/${P.id}/frontdesk/${wid}`, sara.token)).body;
ok(det.checkin_issues.some((i) => i.level === 'override' && /dirty/.test(i.msg)), 'dirty room is flagged before check-in');
const ci0 = await call('POST', `/p/${P.id}/reservations/${wid}/checkin`, sara.token, {});
ok(ci0.status === 409 && ci0.body.needs_override, 'check-in into a dirty room is stopped');
const hk = await call('PATCH', `/p/${P.id}/rooms/${room.id}/hk`, sara.token, { hk_status: 'clean' });
ok(hk.status === 200 && hk.body.hk_status === 'clean', 'front office marks room clean');
const ci = await call('POST', `/p/${P.id}/reservations/${wid}/checkin`, sara.token, { payment: { code: '906', amount: 5000, remark: 'Advance at check-in' } });
ok(ci.status === 201 && ci.body.folio_id && ci.body.payment.balance === -5000, 'check-in opens folio and takes 5,000 advance');
const fid = ci.body.folio_id;
const ci2 = await call('POST', `/p/${P.id}/reservations/${wid}/checkin`, sara.token, {});
ok(ci2.status === 409, 'cannot check in twice');

const near = (a, b) => Math.abs(a - b) < 0.005;
const post = (b, tok = sara.token) => call('POST', `/p/${P.id}/folios/${fid}/post`, tok, b);
const noOut = await post({ code: '201', amount: 3000 });
ok(noOut.status === 400 && /outlet/.test(noOut.body.message), 'F&B code needs an outlet');
const food = await post({ code: '201', amount: 3000, discount: 200, outlet: 'Restaurant 1', remark: 'Dinner' });
ok(food.status === 201, '201 Food posted with discount');
let F = (await call('GET', `/p/${P.id}/folios/${fid}`, sara.token)).body;
const kids = F.lines.filter((l) => l.parent_id === food.body.line_id);
const scL = kids.find((l) => l.line_type === 'sc'), taxL = kids.find((l) => l.line_type === 'tax'), discL = kids.find((l) => l.line_type === 'disc');
ok(discL.credit === 200 && scL.debit === 280 && taxL.debit === 492.8, 'discount before SC and tax: SC 280 on 2,800, tax 492.80 on 3,080');
ok(near(F.totals.balance, 3000 - 200 + 280 + 492.8 - 5000), 'balance = charges − payments');
const laundry = await post({ code: '401', amount: 1000 });
ok(laundry.status === 201 && near(laundry.body.balance, F.totals.balance + 1160), '401 Laundry + 16% tax on services');

const wrongCode = await post({ code: '199', amount: 100, reverses_id: food.body.line_id, reason: 'Wrong amount', pin: '1234' });
ok(wrongCode.status === 400 && /299/.test(wrongCode.body.message), 'F&B is reversed with 299, not 199');
const badPin = await post({ code: '299', amount: 1500, reverses_id: food.body.line_id, reason: 'Wrong amount', pin: '0000' });
ok(badPin.status === 403, 'reversal with wrong manager PIN refused');
const noReason = await post({ code: '299', amount: 1500, reverses_id: food.body.line_id, pin: '1234' });
ok(noReason.status === 400, 'reversal needs a reason');
const rev = await post({ code: '299', amount: 1500, reverses_id: food.body.line_id, reason: 'Guest complaint', pin: '1234' });
ok(rev.status === 201, 'half of 201 reversed with 299 + manager PIN');
F = (await call('GET', `/p/${P.id}/folios/${fid}`, sara.token)).body;
const rl = F.lines.filter((l) => l.parent_id === rev.body.line_id);
ok(rl.some((l) => l.code === '399' && l.debit === -140) && rl.some((l) => l.code === '399' && l.debit === -246.4) && rl.some((l) => l.code === '299' && l.credit === -100),
  'linked SC, tax and discount reverse 50% (399 / 299)');
const revLine = F.lines.find((l) => l.id === rev.body.line_id);
ok(revLine.gl === '4200' && revLine.debit === -1500 && revLine.approved_by_name, 'reversal keeps the same GL and records the approving manager');
const tooMuch = await post({ code: '299', amount: 1501, reverses_id: food.body.line_id, reason: 'Wrong amount', pin: '1234' });
ok(tooMuch.status === 400, 'cannot reverse more than what is left');
const depLine = F.lines.find((l) => l.code === '906');
const refund = await post({ code: '999', amount: 3000, reverses_id: depLine.id, reason: 'Other', remark: 'Part refund to guest', pin: '1234' });
ok(refund.status === 201 && near(refund.body.balance, F.totals.balance + 3000), '999 refund of part of the advance');

const co0 = await call('POST', `/p/${P.id}/reservations/${wid}/checkout`, sara.token, { early: true });
ok(co0.status === 409 && co0.body.balance > 0, 'check-out refused while balance is due');
const pay = await post({ code: '902', amount: co0.body.balance });
ok(pay.status === 201 && pay.body.balance === 0, '902 Card settles the folio to zero');
const co1 = await call('POST', `/p/${P.id}/reservations/${wid}/checkout`, sara.token, {});
ok(co1.status === 409 && co1.body.needs_early, 'early check-out must be confirmed');
const co = await call('POST', `/p/${P.id}/reservations/${wid}/checkout`, sara.token, { early: true });
ok(co.status === 201, 'guest checked out');
const after2 = (await call('GET', `/p/${P.id}/frontdesk/${wid}`, T)).body;
ok(after2.status === 'checked_out' && after2.folio.status === 'closed' && after2.departure === add(bd, 1) && after2.room_status[0].hk_status === 'dirty',
  'folio closed, stay cut to 1 night, room dirty');
const late = await post({ code: '101', amount: 100 });
ok(late.status === 400, 'no posting on a closed folio');

// house account: walk-in restaurant sale settled at once
const ha = await call('POST', `/p/${P.id}/folios`, sara.token, { name: 'Smoke walk-in table 6' });
ok(ha.status === 201 && ha.body.kind === 'house', 'house account opened');
const hp = (b) => call('POST', `/p/${P.id}/folios/${ha.body.id}/post`, sara.token, b);
const hs = await hp({ code: '202', amount: 1000, outlet: 'Coffee Shop' });
const hc = await call('POST', `/p/${P.id}/folios/${ha.body.id}/close`, sara.token);
ok(hc.status === 409, 'house account with balance cannot close');
await hp({ code: '901', amount: hs.body.balance });
const hc2 = await call('POST', `/p/${P.id}/folios/${ha.body.id}/close`, sara.token);
ok(hc2.status === 201, 'house account settled with 901 Cash and closed');

const bilal = await login('bilal@demohotel.pk');
ok((await call('POST', `/p/${P.id}/folios/${fid}/post`, bilal.token, { code: '901', amount: 1 })).status === 403, 'reservations user cannot post to folios (RBAC)');
ok((await call('PUT', `/p/${P.id}/charge-codes/101`, sara.token, { name: 'x', grp: 'room', kind: 'charge', reversal_code: '199' })).status === 403, 'front office cannot edit charge codes');
const na = await call('GET', `/p/${P.id}/night-audit`, T);
ok(na.status === 200 && na.body.business_date === bd && Array.isArray(na.body.room_nights), 'night audit preview');
ok((await call('POST', `/p/${P.id}/night-audit`, sara.token, {})).status === 403, 'front office cannot run night audit');

// Full night audit rolls the business date. Only when asked (SMOKE_AUDIT=1), on the 2nd property.
if (process.env.SMOKE_AUDIT === '1') {
  const P2 = admin.user.properties[1];
  const pre = (await call('GET', `/p/${P2.id}/night-audit`, T)).body;
  for (const d of pre.pending_departures) {
    const fd = (await call('GET', `/p/${P2.id}/frontdesk/${d.id}`, T)).body;
    if (fd.folio && fd.folio.balance) await call('POST', `/p/${P2.id}/folios/${fd.folio.id}/post`, T, { code: '905', amount: fd.folio.balance });
    await call('POST', `/p/${P2.id}/reservations/${d.id}/checkout`, T, {});
  }
  const run = await call('POST', `/p/${P2.id}/night-audit`, T, { no_shows: true });
  ok(run.status === 201 && run.body.business_date === add(pre.business_date, 1) && run.body.room_nights_posted === pre.to_post,
    `night audit posted ${run.body.room_nights_posted} room nights and rolled date`);
}

console.log(`\nAll ${pass} checks passed`);
