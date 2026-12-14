import { BadRequestException, Body, Controller, Get, Param, ParseIntPipe, Put, Query } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuthUser, CurrentUser, Perm } from '../auth/auth.guard';
import { addDays, diffDays, isIsoDate } from '../common/dates';
import { HOLDING, countRooms, loadPricing, loadRestrictions } from './inventory';

function range(from: unknown, days: unknown) {
  if (!isIsoDate(from)) throw new BadRequestException('from must be YYYY-MM-DD');
  const n = Number(days ?? 14);
  if (!Number.isInteger(n) || n < 1 || n > 62) throw new BadRequestException('days must be 1 to 62');
  const list: string[] = [];
  for (let i = 0; i < n; i++) list.push(addDays(from, i));
  return { from, to: addDays(from, n), list };
}

function inclusiveDays(from: unknown, to: unknown) {
  if (!isIsoDate(from) || !isIsoDate(to) || to < from) throw new BadRequestException('Give from and to dates (to ≥ from)');
  if (diffDays(from, to) > 366) throw new BadRequestException('At most one year at a time');
  const list: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) list.push(d);
  return list;
}

@Controller('api/p/:pid')
export class AvailabilityController {
  constructor(private db: DbService) {}

  /** Room type × date grid: availability, counts, restrictions and rates of every plan. */
  @Get('availability')
  @Perm('availability.view')
  async grid(@Param('pid', ParseIntPipe) pid: number, @Query('from') from: string, @Query('days') days: string) {
    const r = range(from, days);
    const [types, plans] = await Promise.all([
      this.db.q('SELECT id, code, name, color, max_occupancy, max_adults FROM room_types WHERE property_id = $1 AND active ORDER BY sort_order, id', [pid]),
      this.db.q('SELECT id, code, name, meal_plan, cancel_policy FROM rate_plans WHERE property_id = $1 AND active ORDER BY sort_order, id', [pid]),
    ]);
    const counts = await countRooms(this.db.pool, pid, r.from, r.to);
    const rx = await loadRestrictions(this.db.pool, pid, r.from, r.to);
    const pricing = await loadPricing(this.db.pool, pid, r.from, r.to);
    const cells: Record<number, Record<string, any>> = {};
    for (const t of types) {
      cells[t.id] = {};
      for (const d of r.list) {
        const rates: Record<number, number | null> = {};
        const overrides: number[] = [];
        for (const p of plans) {
          rates[p.id] = pricing.rate(p.id, t.id, d);
          if (pricing.isOverride(p.id, t.id, d)) overrides.push(p.id);
        }
        cells[t.id][d] = { ...counts[t.id][d], rx: rx(t.id, d), rates, overrides };
      }
    }
    return { days: r.list, types, plans, cells };
  }

  /** Room × date tape chart: stays, out-of-order blocks and unassigned room lines. */
  @Get('tape-chart')
  @Perm('availability.view')
  async tape(@Param('pid', ParseIntPipe) pid: number, @Query('from') from: string, @Query('days') days: string) {
    const r = range(from, days);
    const rooms = await this.db.q(
      `SELECT r.id, r.number, r.floor, r.hk_status, r.room_type_id, rt.code AS type_code
         FROM rooms r JOIN room_types rt ON rt.id = r.room_type_id
        WHERE r.property_id = $1 AND r.active ORDER BY rt.sort_order, rt.id, r.number`, [pid]);
    const stays = await this.db.q(
      `SELECT rr.id AS line_id, rr.room_id, rr.room_type_id, rr.arrival, rr.departure, rr.adults, rr.children,
              re.id AS reservation_id, re.res_no, re.status, re.guest_name, re.source, rp.code AS plan_code
         FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
         JOIN rate_plans rp ON rp.id = rr.rate_plan_id
        WHERE rr.property_id = $1 AND rr.status = 'active' AND re.status = ANY($4)
          AND rr.arrival < $3 AND $2 < rr.departure
        ORDER BY rr.arrival`, [pid, r.from, r.to, HOLDING]);
    const blocks = await this.db.q(
      `SELECT id, room_id, start_date, end_date, reason FROM room_blocks
        WHERE property_id = $1 AND start_date < $3 AND $2 < end_date`, [pid, r.from, r.to]);
    return {
      days: r.list, rooms,
      stays: stays.filter((s) => s.room_id),
      unassigned: stays.filter((s) => !s.room_id),
      blocks,
    };
  }

  /** Set restrictions for room types over a date range (inclusive). Only the fields sent are changed. */
  @Put('availability/restrictions')
  @Perm('availability.edit')
  async setRestrictions(@Param('pid', ParseIntPipe) pid: number, @CurrentUser() u: AuthUser, @Body() b: any) {
    const days = inclusiveDays(b.from, b.to);
    const typeIds = await this.ownTypes(pid, b.room_type_ids);
    const f = (v: unknown) => (v === undefined || v === null ? null : !!v);
    const ms = b.min_stay === undefined || b.min_stay === null ? null : Number(b.min_stay);
    if (ms !== null && (!Number.isInteger(ms) || ms < 1 || ms > 30)) throw new BadRequestException('Min stay must be 1 to 30');
    await this.db.tx(async (c) => {
      for (const t of typeIds) for (const d of days) {
        await c.query(
          `INSERT INTO restrictions (property_id, room_type_id, day, stop_sell, cta, ctd, min_stay)
           VALUES ($1,$2,$3, coalesce($4,false), coalesce($5,false), coalesce($6,false), coalesce($7,1))
           ON CONFLICT (room_type_id, day) DO UPDATE SET
             stop_sell = coalesce($4, restrictions.stop_sell), cta = coalesce($5, restrictions.cta),
             ctd = coalesce($6, restrictions.ctd), min_stay = coalesce($7, restrictions.min_stay)`,
          [pid, t, d, f(b.stop_sell), f(b.cta), f(b.ctd), ms]);
      }
      await c.query(`INSERT INTO audit_log (property_id, user_id, entity, action, detail) VALUES ($1,$2,'restrictions','update',$3)`,
        [pid, u.id, JSON.stringify(b)]);
    });
    return { ok: true, updated: typeIds.length * days.length };
  }

  /** Override the nightly rate of a plan for room types over a date range (inclusive). amount null = back to base price. */
  @Put('availability/rates')
  @Perm('availability.edit')
  async setRates(@Param('pid', ParseIntPipe) pid: number, @CurrentUser() u: AuthUser, @Body() b: any) {
    const days = inclusiveDays(b.from, b.to);
    const typeIds = await this.ownTypes(pid, b.room_type_ids);
    const plan = await this.db.one('SELECT id FROM rate_plans WHERE id = $1 AND property_id = $2', [Number(b.rate_plan_id), pid]);
    if (!plan) throw new BadRequestException('Pick a rate plan');
    const amount = b.amount === null || b.amount === '' || b.amount === undefined ? null : Number(b.amount);
    if (amount !== null && (!isFinite(amount) || amount <= 0)) throw new BadRequestException('Rate must be more than 0');
    await this.db.tx(async (c) => {
      for (const t of typeIds) for (const d of days) {
        if (amount === null) await c.query('DELETE FROM daily_rates WHERE rate_plan_id = $1 AND room_type_id = $2 AND day = $3', [plan.id, t, d]);
        else await c.query(
          `INSERT INTO daily_rates (property_id, rate_plan_id, room_type_id, day, amount) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (rate_plan_id, room_type_id, day) DO UPDATE SET amount = EXCLUDED.amount`, [pid, plan.id, t, d, amount]);
      }
      await c.query(`INSERT INTO audit_log (property_id, user_id, entity, action, detail) VALUES ($1,$2,'rates','update',$3)`,
        [pid, u.id, JSON.stringify(b)]);
    });
    return { ok: true, updated: typeIds.length * days.length };
  }

  private async ownTypes(pid: number, ids: unknown) {
    if (!Array.isArray(ids) || !ids.length) throw new BadRequestException('Pick at least one room type');
    const rows = await this.db.q('SELECT id FROM room_types WHERE property_id = $1 AND id = ANY($2::int[])', [pid, ids.map(Number)]);
    if (rows.length !== ids.length) throw new BadRequestException('Unknown room type');
    return rows.map((r) => r.id as number);
  }
}
