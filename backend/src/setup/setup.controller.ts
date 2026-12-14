import {
  BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param,
  ParseIntPipe, Post, Put,
} from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuthUser, CurrentUser, Perm } from '../auth/auth.guard';
import { isIsoDate } from '../common/dates';

const req = (v: unknown, name: string) => {
  if (v === undefined || v === null || String(v).trim() === '') throw new BadRequestException(`${name} is required`);
  return String(v).trim();
};
const int = (v: unknown, name: string, min = 0) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) throw new BadRequestException(`${name} must be a whole number ≥ ${min}`);
  return n;
};
const money = (v: unknown, name: string) => {
  const n = Number(v);
  if (!isFinite(n) || n < 0) throw new BadRequestException(`${name} must be a positive amount`);
  return n;
};
const rate = (v: unknown, name: string) => {
  const n = Number(v);
  if (!isFinite(n) || n < 0 || n > 1) throw new BadRequestException(`${name} must be between 0 and 1 (e.g. 0.16)`);
  return n;
};

/** Property setup: property, room types, rooms, rate plans and base prices. */
@Controller('api')
export class SetupController {
  constructor(private db: DbService) {}

  // ---------- properties ----------
  @Post('properties')
  async createProperty(@CurrentUser() u: AuthUser, @Body() b: any) {
    if (!u.is_admin) throw new ForbiddenException('Only an admin can add a property');
    const bd = b.business_date ?? new Date().toISOString().slice(0, 10);
    if (!isIsoDate(bd)) throw new BadRequestException('business_date must be YYYY-MM-DD');
    return this.db.one(
      `INSERT INTO properties (code, name, city, currency, tax_rate, service_rate, business_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req(b.code, 'Code').toUpperCase(), req(b.name, 'Name'), b.city || null, b.currency || 'PKR',
        rate(b.tax_rate ?? 0.16, 'Tax rate'), rate(b.service_rate ?? 0.1, 'Service charge'), bd]);
  }

  @Get('p/:pid')
  @Perm('setup.view')
  getProperty(@Param('pid', ParseIntPipe) pid: number) {
    return this.db.one('SELECT * FROM properties WHERE id = $1', [pid]);
  }

  @Put('p/:pid')
  @Perm('setup.edit')
  async updateProperty(@Param('pid', ParseIntPipe) pid: number, @Body() b: any) {
    if (b.business_date !== undefined && !isIsoDate(b.business_date)) throw new BadRequestException('business_date must be YYYY-MM-DD');
    return this.db.one(
      `UPDATE properties SET name = COALESCE($2, name), city = COALESCE($3, city),
              tax_rate = COALESCE($4, tax_rate), service_rate = COALESCE($5, service_rate),
              business_date = COALESCE($6, business_date)
        WHERE id = $1 RETURNING *`,
      [pid, b.name ?? null, b.city ?? null, b.tax_rate === undefined ? null : rate(b.tax_rate, 'Tax rate'),
        b.service_rate === undefined ? null : rate(b.service_rate, 'Service charge'), b.business_date ?? null]);
  }

  // ---------- room types ----------
  @Get('p/:pid/room-types')
  @Perm('availability.view')
  roomTypes(@Param('pid', ParseIntPipe) pid: number) {
    return this.db.q(
      `SELECT rt.*, (SELECT count(*) FROM rooms r WHERE r.room_type_id = rt.id AND r.active)::int AS room_count
         FROM room_types rt WHERE property_id = $1 ORDER BY sort_order, id`, [pid]);
  }

  @Post('p/:pid/room-types')
  @Perm('setup.edit')
  createRoomType(@Param('pid', ParseIntPipe) pid: number, @Body() b: any) {
    return this.db.one(
      `INSERT INTO room_types (property_id, code, name, max_adults, max_children, max_occupancy, color, sort_order)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [pid, req(b.code, 'Code').toUpperCase(), req(b.name, 'Name'), int(b.max_adults ?? 2, 'Max adults', 1),
        int(b.max_children ?? 0, 'Max children'), int(b.max_occupancy ?? 3, 'Max occupancy', 1), b.color || '#2563eb',
        int(b.sort_order ?? 0, 'Sort order')]);
  }

  @Put('p/:pid/room-types/:id')
  @Perm('setup.edit')
  async updateRoomType(@Param('pid', ParseIntPipe) pid: number, @Param('id', ParseIntPipe) id: number, @Body() b: any) {
    const r = await this.db.one(
      `UPDATE room_types SET name = $3, max_adults = $4, max_children = $5, max_occupancy = $6, color = $7,
              sort_order = $8, active = $9
        WHERE id = $2 AND property_id = $1 RETURNING *`,
      [pid, id, req(b.name, 'Name'), int(b.max_adults, 'Max adults', 1), int(b.max_children, 'Max children'),
        int(b.max_occupancy, 'Max occupancy', 1), b.color || '#2563eb', int(b.sort_order ?? 0, 'Sort order'), b.active !== false]);
    if (!r) throw new NotFoundException();
    return r;
  }

  // ---------- rooms ----------
  @Get('p/:pid/rooms')
  @Perm('availability.view')
  rooms(@Param('pid', ParseIntPipe) pid: number) {
    return this.db.q(
      `SELECT r.*, rt.code AS type_code, rt.name AS type_name FROM rooms r
         JOIN room_types rt ON rt.id = r.room_type_id
        WHERE r.property_id = $1 ORDER BY rt.sort_order, r.number`, [pid]);
  }

  @Post('p/:pid/rooms')
  @Perm('setup.edit')
  async createRoom(@Param('pid', ParseIntPipe) pid: number, @Body() b: any) {
    await this.ownType(pid, b.room_type_id);
    return this.db.one(
      `INSERT INTO rooms (property_id, room_type_id, number, floor, hk_status) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [pid, b.room_type_id, req(b.number, 'Room number'), b.floor || null, this.hk(b.hk_status)]);
  }

  @Put('p/:pid/rooms/:id')
  @Perm('setup.edit')
  async updateRoom(@Param('pid', ParseIntPipe) pid: number, @Param('id', ParseIntPipe) id: number, @Body() b: any) {
    await this.ownType(pid, b.room_type_id);
    const r = await this.db.one(
      `UPDATE rooms SET room_type_id = $3, number = $4, floor = $5, hk_status = $6, active = $7
        WHERE id = $2 AND property_id = $1 RETURNING *`,
      [pid, id, b.room_type_id, req(b.number, 'Room number'), b.floor || null, this.hk(b.hk_status), b.active !== false]);
    if (!r) throw new NotFoundException();
    return r;
  }

  private hk(s: unknown) {
    const v = String(s || 'clean');
    if (!['clean', 'dirty', 'inspected'].includes(v)) throw new BadRequestException('hk_status must be clean, dirty or inspected');
    return v;
  }

  private async ownType(pid: number, id: unknown) {
    const t = await this.db.one('SELECT id FROM room_types WHERE id = $1 AND property_id = $2', [Number(id), pid]);
    if (!t) throw new BadRequestException('Pick a room type of this property');
  }

  // ---------- rate plans + base prices ----------
  @Get('p/:pid/rate-plans')
  @Perm('availability.view')
  async ratePlans(@Param('pid', ParseIntPipe) pid: number) {
    const plans = await this.db.q('SELECT * FROM rate_plans WHERE property_id = $1 ORDER BY sort_order, id', [pid]);
    const prices = await this.db.q('SELECT * FROM rate_plan_prices WHERE property_id = $1', [pid]);
    return plans.map((p) => ({ ...p, prices: prices.filter((x) => x.rate_plan_id === p.id) }));
  }

  @Post('p/:pid/rate-plans')
  @Perm('setup.edit')
  async createRatePlan(@Param('pid', ParseIntPipe) pid: number, @Body() b: any) {
    return this.db.tx(async (c) => {
      const p = (await c.query(
        `INSERT INTO rate_plans (property_id, code, name, meal_plan, cancel_policy, refundable, sort_order)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [pid, req(b.code, 'Code').toUpperCase(), req(b.name, 'Name'), b.meal_plan || 'RO',
          b.cancel_policy || 'Free cancel 48h', b.refundable !== false, int(b.sort_order ?? 0, 'Sort order')])).rows[0];
      await this.savePrices(c, pid, p.id, b.prices);
      return p;
    });
  }

  @Put('p/:pid/rate-plans/:id')
  @Perm('setup.edit')
  async updateRatePlan(@Param('pid', ParseIntPipe) pid: number, @Param('id', ParseIntPipe) id: number, @Body() b: any) {
    return this.db.tx(async (c) => {
      const p = (await c.query(
        `UPDATE rate_plans SET name = $3, meal_plan = $4, cancel_policy = $5, refundable = $6, active = $7, sort_order = $8
          WHERE id = $2 AND property_id = $1 RETURNING *`,
        [pid, id, req(b.name, 'Name'), b.meal_plan || 'RO', b.cancel_policy || '', b.refundable !== false,
          b.active !== false, int(b.sort_order ?? 0, 'Sort order')])).rows[0];
      if (!p) throw new NotFoundException();
      await this.savePrices(c, pid, id, b.prices);
      return p;
    });
  }

  private async savePrices(c: any, pid: number, planId: number, prices: any) {
    if (!Array.isArray(prices)) return;
    for (const x of prices) {
      const t = await c.query('SELECT id FROM room_types WHERE id = $1 AND property_id = $2', [Number(x.room_type_id), pid]);
      if (!t.rowCount) throw new BadRequestException('Unknown room type in prices');
      await c.query(
        `INSERT INTO rate_plan_prices (property_id, rate_plan_id, room_type_id, weekday_rate, weekend_rate, extra_adult)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (rate_plan_id, room_type_id) DO UPDATE
           SET weekday_rate = EXCLUDED.weekday_rate, weekend_rate = EXCLUDED.weekend_rate, extra_adult = EXCLUDED.extra_adult`,
        [pid, planId, x.room_type_id, money(x.weekday_rate, 'Weekday rate'), money(x.weekend_rate ?? x.weekday_rate, 'Weekend rate'),
          money(x.extra_adult ?? 0, 'Extra adult')]);
    }
  }

  // ---------- out of order ----------
  @Post('p/:pid/room-blocks')
  @Perm('rooms.outoforder')
  async createBlock(@Param('pid', ParseIntPipe) pid: number, @CurrentUser() u: AuthUser, @Body() b: any) {
    if (!isIsoDate(b.start_date) || !isIsoDate(b.end_date) || b.end_date <= b.start_date)
      throw new BadRequestException('Give a start and a later end date');
    const room = await this.db.one('SELECT id FROM rooms WHERE id = $1 AND property_id = $2', [Number(b.room_id), pid]);
    if (!room) throw new BadRequestException('Unknown room');
    const clash = await this.db.one(
      `SELECT re.res_no FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
        WHERE rr.room_id = $1 AND rr.status = 'active' AND re.status IN ('tentative','confirmed','in_house')
          AND rr.arrival < $3 AND $2 < rr.departure LIMIT 1`, [room.id, b.start_date, b.end_date]);
    if (clash) throw new BadRequestException(`Room has reservation ${clash.res_no} in these dates. Move it first.`);
    const r = await this.db.one(
      `INSERT INTO room_blocks (property_id, room_id, start_date, end_date, reason, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`, [pid, room.id, b.start_date, b.end_date, req(b.reason, 'Reason'), u.id]);
    await this.db.q(`INSERT INTO audit_log (property_id, user_id, entity, entity_id, action, detail) VALUES ($1,$2,'room_block',$3,'create',$4)`,
      [pid, u.id, r.id, JSON.stringify(b)]);
    return r;
  }

  @Delete('p/:pid/room-blocks/:id')
  @Perm('rooms.outoforder')
  async deleteBlock(@Param('pid', ParseIntPipe) pid: number, @Param('id', ParseIntPipe) id: number, @CurrentUser() u: AuthUser) {
    const r = await this.db.one('DELETE FROM room_blocks WHERE id = $1 AND property_id = $2 RETURNING *', [id, pid]);
    if (!r) throw new NotFoundException();
    await this.db.q(`INSERT INTO audit_log (property_id, user_id, entity, entity_id, action, detail) VALUES ($1,$2,'room_block',$3,'delete',$4)`,
      [pid, u.id, id, JSON.stringify(r)]);
    return { ok: true };
  }
}
