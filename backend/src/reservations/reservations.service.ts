import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService, Db } from '../db/db.service';
import { Access, AuthUser } from '../auth/auth.guard';
import { diffDays, isIsoDate, nightsOf, round2 } from '../common/dates';
import { HOLDING, countRooms, loadPricing, loadRestrictions } from '../availability/inventory';

export interface LineInput {
  room_type_id: number; rate_plan_id: number; arrival: string; departure: string;
  adults?: number; children?: number; room_id?: number | null;
}
export interface Issue { level: 'block' | 'override'; line?: number; msg: string }

const EDITABLE = ['tentative', 'confirmed', 'in_house'];
const SOURCES = ['Direct', 'Walk-in', 'Phone', 'Email', 'Company', 'Agent', 'Booking.com', 'Expedia', 'Agoda', 'Website'];

@Injectable()
export class ReservationsService {
  constructor(private db: DbService) {}

  /**
   * Prices the room lines night by night and checks availability, restrictions, occupancy and room clashes.
   * 'block' issues can never be saved; 'override' issues can be saved by a user with reservations.override.
   */
  async quote(db: Db, pid: number, raw: unknown, excludeRes = 0, original?: { arrival: string }) {
    const prop = (await db.query('SELECT * FROM properties WHERE id = $1', [pid])).rows[0];
    if (!Array.isArray(raw) || !raw.length) throw new BadRequestException('Add at least one room');
    if (raw.length > 20) throw new BadRequestException('At most 20 rooms per reservation');
    const lines: LineInput[] = raw.map((l: any, i) => {
      if (!isIsoDate(l?.arrival) || !isIsoDate(l?.departure)) throw new BadRequestException(`Room ${i + 1}: give arrival and departure dates`);
      if (l.departure <= l.arrival) throw new BadRequestException(`Room ${i + 1}: departure must be after arrival`);
      if (diffDays(l.arrival, l.departure) > 90) throw new BadRequestException(`Room ${i + 1}: at most 90 nights`);
      return {
        room_type_id: Number(l.room_type_id), rate_plan_id: Number(l.rate_plan_id), arrival: l.arrival, departure: l.departure,
        adults: Math.max(1, Number(l.adults) || 1), children: Math.max(0, Number(l.children) || 0),
        room_id: l.room_id ? Number(l.room_id) : null,
      };
    });
    const from = lines.reduce((m, l) => (l.arrival < m ? l.arrival : m), lines[0].arrival);
    const to = lines.reduce((m, l) => (l.departure > m ? l.departure : m), lines[0].departure);

    const types = Object.fromEntries((await db.query('SELECT * FROM room_types WHERE property_id = $1', [pid])).rows.map((t) => [t.id, t]));
    const plans = Object.fromEntries((await db.query('SELECT * FROM rate_plans WHERE property_id = $1', [pid])).rows.map((p) => [p.id, p]));
    const rooms = Object.fromEntries((await db.query('SELECT * FROM rooms WHERE property_id = $1', [pid])).rows.map((r) => [r.id, r]));
    const counts = await countRooms(db, pid, from, to, excludeRes);
    const rx = await loadRestrictions(db, pid, from, to);
    const pricing = await loadPricing(db, pid, from, to);
    const used: Record<string, number> = {};
    const issues: Issue[] = [];
    const out = [];

    for (const [i, l] of lines.entries()) {
      const n = i + 1;
      const t = types[l.room_type_id];
      const p = plans[l.rate_plan_id];
      if (!t) throw new BadRequestException(`Room ${n}: pick a room type`);
      if (!p) throw new BadRequestException(`Room ${n}: pick a rate plan`);
      const nights = nightsOf(l.arrival, l.departure);
      const isNewArrival = !original || l.arrival !== original.arrival;
      if (isNewArrival && l.arrival < prop.business_date)
        issues.push({ level: 'block', line: n, msg: `Room ${n}: arrival is before the business date (${prop.business_date})` });
      if (l.adults! > t.max_adults || l.children! > t.max_children || l.adults! + l.children! > t.max_occupancy)
        issues.push({ level: 'block', line: n, msg: `Room ${n}: ${t.name} takes max ${t.max_adults} adults, ${t.max_children} children, ${t.max_occupancy} persons` });

      const r0 = rx(t.id, l.arrival);
      if (r0.cta) issues.push({ level: 'override', line: n, msg: `Room ${n}: ${t.name} is closed to arrival on ${l.arrival}` });
      if (r0.min_stay > nights.length) issues.push({ level: 'override', line: n, msg: `Room ${n}: minimum stay is ${r0.min_stay} nights from ${l.arrival}` });
      if (rx(t.id, l.departure).ctd) issues.push({ level: 'override', line: n, msg: `Room ${n}: ${t.name} is closed to departure on ${l.departure}` });

      const extra = Math.max(0, l.adults! - 2) * pricing.extraAdult(p.id, t.id);
      const priced = [];
      const noPrice: string[] = [], full: string[] = [], ss: string[] = [];
      for (const d of nights) {
        const base = pricing.rate(p.id, t.id, d);
        if (base === null) noPrice.push(d);
        priced.push({ day: d, rate: round2((base || 0) + extra) });
        const k = t.id + '|' + d;
        used[k] = (used[k] || 0) + 1;
        const c = counts[t.id]?.[d];
        if (!c || c.avail - used[k] < 0) full.push(d);
        if (rx(t.id, d).stop_sell) ss.push(d);
      }
      if (noPrice.length) issues.push({ level: 'block', line: n, msg: `Room ${n}: ${p.code} has no price for ${t.name}` });
      if (full.length) issues.push({ level: 'override', line: n, msg: `Room ${n}: ${t.name} is sold out on ${full.join(', ')} (overbooking)` });
      if (ss.length) issues.push({ level: 'override', line: n, msg: `Room ${n}: stop-sell on ${ss.join(', ')}` });

      if (l.room_id) {
        const room = rooms[l.room_id];
        if (!room) issues.push({ level: 'block', line: n, msg: `Room ${n}: unknown room` });
        else {
          if (room.room_type_id !== t.id) issues.push({ level: 'block', line: n, msg: `Room ${n}: room ${room.number} is not a ${t.name}` });
          const clash = (await db.query(
            `SELECT re.res_no FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
              WHERE rr.room_id = $1 AND rr.status = 'active' AND re.status = ANY($4) AND re.id <> $5
                AND rr.arrival < $3 AND $2 < rr.departure LIMIT 1`, [room.id, l.arrival, l.departure, HOLDING, excludeRes])).rows[0];
          if (clash) issues.push({ level: 'block', line: n, msg: `Room ${n}: room ${room.number} is taken by ${clash.res_no}` });
          const ooo = (await db.query(
            'SELECT reason FROM room_blocks WHERE room_id = $1 AND start_date < $3 AND $2 < end_date LIMIT 1', [room.id, l.arrival, l.departure])).rows[0];
          if (ooo) issues.push({ level: 'block', line: n, msg: `Room ${n}: room ${room.number} is out of order (${ooo.reason})` });
          if (lines.some((o, j) => j < i && o.room_id === l.room_id && o.arrival < l.departure && l.arrival < o.departure))
            issues.push({ level: 'block', line: n, msg: `Room ${n}: room ${room.number} is used twice` });
        }
      }
      const room_total = round2(priced.reduce((s, x) => s + x.rate, 0));
      out.push({
        ...l, nights: priced, room_total,
        room_type: { id: t.id, code: t.code, name: t.name },
        rate_plan: { id: p.id, code: p.code, name: p.name, cancel_policy: p.cancel_policy, refundable: p.refundable },
        room_number: l.room_id ? rooms[l.room_id]?.number : null,
      });
    }
    // Service charge on room; tax on room + service charge (as in the mockup).
    const room_total = round2(out.reduce((s, l) => s + l.room_total, 0));
    const service = round2(room_total * prop.service_rate);
    const tax = round2((room_total + service) * prop.tax_rate);
    return {
      currency: prop.currency, service_rate: prop.service_rate, tax_rate: prop.tax_rate,
      lines: out, room_total, service, tax, grand_total: round2(room_total + service + tax),
      arrival: from, departure: to, issues,
      ok: !issues.length,
    };
  }

  private guest(b: any) {
    const name = String(b?.guest_name || '').trim();
    if (!name) throw new BadRequestException('Guest name is required');
    const email = b.email ? String(b.email).trim() : null;
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('Email looks wrong');
    const source = b.source && SOURCES.includes(b.source) ? b.source : 'Direct';
    return { name, phone: b.phone ? String(b.phone).trim() : null, email, company: b.company || null, source, notes: b.notes || null };
  }

  private checkIssues(q: { issues: Issue[] }, override: boolean, access: Access) {
    if (!q.issues.length) return;
    const blocks = q.issues.filter((i) => i.level === 'block');
    if (blocks.length) throw new ConflictException({ message: blocks.map((i) => i.msg).join('\n'), issues: q.issues });
    if (!override) throw new ConflictException({ message: 'Restrictions or no availability. A manager can override.', issues: q.issues, needs_override: true });
    if (!access.permissions.includes('reservations.override'))
      throw new ForbiddenException({ message: 'You have no right to override restrictions or overbook', issues: q.issues });
  }

  private async saveLines(c: PoolClient, pid: number, resId: number, lines: any[]) {
    for (const l of lines) {
      const id = (await c.query(
        `INSERT INTO reservation_rooms (reservation_id, property_id, room_type_id, room_id, rate_plan_id, arrival, departure, adults, children, room_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [resId, pid, l.room_type_id, l.room_id || null, l.rate_plan_id, l.arrival, l.departure, l.adults, l.children, l.room_total])).rows[0].id;
      for (const n of l.nights) await c.query('INSERT INTO reservation_nights (reservation_room_id, day, rate) VALUES ($1,$2,$3)', [id, n.day, n.rate]);
    }
  }

  private audit(c: Db, pid: number, user: number, id: number, action: string, detail: any) {
    return c.query(`INSERT INTO audit_log (property_id, user_id, entity, entity_id, action, detail) VALUES ($1,$2,'reservation',$3,$4,$5)`,
      [pid, user, id, action, JSON.stringify(detail)]);
  }

  async create(pid: number, user: AuthUser, access: Access, b: any) {
    const g = this.guest(b);
    const status = b.status === 'tentative' ? 'tentative' : 'confirmed';
    return this.db.tx(async (c) => {
      // One booking at a time per property, so two clerks cannot sell the last room twice.
      await c.query('SELECT pg_advisory_xact_lock($1)', [pid]);
      const q = await this.quote(c, pid, b.lines);
      this.checkIssues(q, !!b.override, access);
      const no = (await c.query('UPDATE properties SET next_res_no = next_res_no + 1 WHERE id = $1 RETURNING next_res_no - 1 AS n', [pid])).rows[0].n;
      const res = (await c.query(
        `INSERT INTO reservations (property_id, res_no, status, guest_name, phone, email, company, source, notes, arrival, departure,
                                   room_total, service_total, tax_total, grand_total, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
        [pid, 'R-' + no, status, g.name, g.phone, g.email, g.company, g.source, g.notes, q.arrival, q.departure,
          q.room_total, q.service, q.tax, q.grand_total, user.id])).rows[0];
      await this.saveLines(c, pid, res.id, q.lines);
      await this.audit(c, pid, user.id, res.id, 'create', { status, total: q.grand_total, overridden: q.issues.map((i) => i.msg) });
      return res;
    });
  }

  async modify(pid: number, id: number, user: AuthUser, access: Access, b: any) {
    const g = this.guest(b);
    return this.db.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock($1)', [pid]);
      const cur = (await c.query('SELECT * FROM reservations WHERE id = $1 AND property_id = $2 FOR UPDATE', [id, pid])).rows[0];
      if (!cur) throw new NotFoundException('Reservation not found');
      if (!EDITABLE.includes(cur.status)) throw new BadRequestException(`A ${cur.status.replace('_', ' ')} reservation cannot be changed`);
      const q = await this.quote(c, pid, b.lines, id, { arrival: cur.arrival });
      if (cur.status === 'in_house' && q.lines.some((l) => l.arrival !== cur.arrival))
        throw new BadRequestException('Guest is in house: arrival date cannot change');
      this.checkIssues(q, !!b.override, access);
      let status = cur.status;
      if (cur.status !== 'in_house' && (b.status === 'tentative' || b.status === 'confirmed')) status = b.status;
      const res = (await c.query(
        `UPDATE reservations SET status = $3, guest_name = $4, phone = $5, email = $6, company = $7, source = $8, notes = $9,
                arrival = $10, departure = $11, room_total = $12, service_total = $13, tax_total = $14, grand_total = $15, updated_at = now()
          WHERE id = $1 AND property_id = $2 RETURNING *`,
        [id, pid, status, g.name, g.phone, g.email, g.company, g.source, g.notes, q.arrival, q.departure,
          q.room_total, q.service, q.tax, q.grand_total])).rows[0];
      await c.query('DELETE FROM reservation_rooms WHERE reservation_id = $1', [id]);
      await this.saveLines(c, pid, id, q.lines);
      await this.audit(c, pid, user.id, id, 'modify', {
        from: { arrival: cur.arrival, departure: cur.departure, total: cur.grand_total, status: cur.status },
        to: { arrival: q.arrival, departure: q.departure, total: q.grand_total, status }, overridden: q.issues.map((i) => i.msg),
      });
      return res;
    });
  }

  /** Cancel or no-show. Fee = first night of each room for late cancel / no-show, unless waived. */
  async cancel(pid: number, id: number, user: AuthUser, b: any) {
    const type = ['free', 'late', 'no_show'].includes(b?.type) ? b.type : null;
    if (!type) throw new BadRequestException('Pick cancel type: free, late or no_show');
    const reason = String(b?.reason || '').trim();
    if (!reason) throw new BadRequestException('Reason is required');
    return this.db.tx(async (c) => {
      const cur = (await c.query(
        `SELECT re.*, p.business_date FROM reservations re JOIN properties p ON p.id = re.property_id
          WHERE re.id = $1 AND re.property_id = $2 FOR UPDATE OF re`, [id, pid])).rows[0];
      if (!cur) throw new NotFoundException('Reservation not found');
      if (!['tentative', 'confirmed'].includes(cur.status)) throw new BadRequestException(`A ${cur.status.replace('_', ' ')} reservation cannot be cancelled`);
      if (type === 'no_show' && cur.arrival > cur.business_date) throw new BadRequestException('No-show only on or after the arrival date');
      const first = (await c.query(
        `SELECT coalesce(sum(n.rate), 0)::float s FROM reservation_rooms rr JOIN reservation_nights n
           ON n.reservation_room_id = rr.id AND n.day = rr.arrival WHERE rr.reservation_id = $1 AND rr.status = 'active'`, [id])).rows[0].s;
      const fee = type === 'free' || b.waive ? 0 : first;
      const res = (await c.query(
        `UPDATE reservations SET status = $3, cancel_type = $4, cancel_reason = $5, cancel_fee = $6, cancelled_at = now(), updated_at = now()
          WHERE id = $1 AND property_id = $2 RETURNING *`,
        [id, pid, type === 'no_show' ? 'no_show' : 'cancelled', type, reason, fee])).rows[0];
      await c.query(`UPDATE reservation_rooms SET status = 'cancelled' WHERE reservation_id = $1`, [id]);
      await this.audit(c, pid, user.id, id, type === 'no_show' ? 'no_show' : 'cancel', { type, reason, fee, waived: !!b.waive });
      return res;
    });
  }

  /** Assign, move or un-assign the room of one line (tape chart room move). */
  async assignRoom(pid: number, id: number, lineId: number, user: AuthUser, roomId: number | null) {
    return this.db.tx(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock($1)', [pid]);
      const l = (await c.query(
        `SELECT rr.*, re.status AS res_status FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
          WHERE rr.id = $1 AND rr.reservation_id = $2 AND rr.property_id = $3`, [lineId, id, pid])).rows[0];
      if (!l) throw new NotFoundException('Room line not found');
      if (!EDITABLE.includes(l.res_status) || l.status !== 'active') throw new BadRequestException('This reservation cannot be changed');
      if (roomId) {
        const room = (await c.query('SELECT * FROM rooms WHERE id = $1 AND property_id = $2 AND active', [roomId, pid])).rows[0];
        if (!room) throw new BadRequestException('Unknown room');
        if (room.room_type_id !== l.room_type_id) throw new BadRequestException('Room is a different room type. Change the room type in the booking form instead.');
        const clash = (await c.query(
          `SELECT re.res_no FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
            WHERE rr.room_id = $1 AND rr.id <> $2 AND rr.status = 'active' AND re.status = ANY($5)
              AND rr.arrival < $4 AND $3 < rr.departure LIMIT 1`, [roomId, lineId, l.arrival, l.departure, HOLDING])).rows[0];
        if (clash) throw new ConflictException(`Room ${room.number} is taken by ${clash.res_no}`);
        const ooo = (await c.query('SELECT 1 FROM room_blocks WHERE room_id = $1 AND start_date < $3 AND $2 < end_date', [roomId, l.arrival, l.departure])).rowCount;
        if (ooo) throw new ConflictException(`Room ${room.number} is out of order in these dates`);
      }
      await c.query('UPDATE reservation_rooms SET room_id = $2 WHERE id = $1', [lineId, roomId]);
      await this.audit(c, pid, user.id, id, 'room_move', { line: lineId, from: l.room_id, to: roomId });
      return { ok: true };
    });
  }

  async list(pid: number, f: any) {
    const where = ['re.property_id = $1'];
    const args: any[] = [pid];
    const add = (sql: string, v: any) => { args.push(v); where.push(sql.replace(/\?/g, '$' + args.length)); };
    if (f.q) add('(re.guest_name ILIKE ? OR re.res_no ILIKE ? OR re.phone ILIKE ? OR re.company ILIKE ?)', '%' + f.q + '%');
    if (f.status) add('re.status = ANY(?)', String(f.status).split(','));
    if (isIsoDate(f.from)) add('re.departure > ?', f.from);
    if (isIsoDate(f.to)) add('re.arrival <= ?', f.to);
    if (isIsoDate(f.arrival)) add('re.arrival = ?', f.arrival);
    return this.db.q(
      `SELECT re.id, re.res_no, re.status, re.guest_name, re.phone, re.company, re.source, re.arrival, re.departure, re.grand_total,
              (re.departure - re.arrival) AS nights,
              (SELECT count(*)::int FROM reservation_rooms rr WHERE rr.reservation_id = re.id AND rr.status = 'active') AS rooms,
              (SELECT string_agg(DISTINCT rt.code, ', ') FROM reservation_rooms rr JOIN room_types rt ON rt.id = rr.room_type_id WHERE rr.reservation_id = re.id) AS types,
              (SELECT string_agg(r.number, ', ' ORDER BY r.number) FROM reservation_rooms rr JOIN rooms r ON r.id = rr.room_id WHERE rr.reservation_id = re.id) AS room_numbers
         FROM reservations re WHERE ${where.join(' AND ')}
        ORDER BY re.arrival, re.id LIMIT 300`, args);
  }

  async get(pid: number, id: number) {
    const res = await this.db.one('SELECT * FROM reservations WHERE id = $1 AND property_id = $2', [id, pid]);
    if (!res) throw new NotFoundException('Reservation not found');
    const lines = await this.db.q(
      `SELECT rr.*, rt.code AS type_code, rt.name AS type_name, rp.code AS plan_code, rp.name AS plan_name, rp.cancel_policy, r.number AS room_number,
              (SELECT json_agg(json_build_object('day', to_char(n.day, 'YYYY-MM-DD'), 'rate', n.rate) ORDER BY n.day)
                 FROM reservation_nights n WHERE n.reservation_room_id = rr.id) AS nights
         FROM reservation_rooms rr JOIN room_types rt ON rt.id = rr.room_type_id JOIN rate_plans rp ON rp.id = rr.rate_plan_id
         LEFT JOIN rooms r ON r.id = rr.room_id
        WHERE rr.reservation_id = $1 ORDER BY rr.id`, [id]);
    const history = await this.db.q(
      `SELECT a.action, a.detail, a.at, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
        WHERE a.entity = 'reservation' AND a.entity_id = $1 ORDER BY a.at DESC`, [id]);
    return { ...res, nights: Math.max(0, diffDays(res.arrival, res.departure)), lines, history };
  }

  sources() { return SOURCES; }
}

