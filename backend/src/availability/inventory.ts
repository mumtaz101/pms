import { Db } from '../db/db.service';
import { isWeekend } from '../common/dates';

/** Reservation statuses that hold a room. */
export const HOLDING = ['tentative', 'confirmed', 'in_house', 'checked_out'];

export interface DayCount {
  total: number; ooo: number; booked: number; avail: number;
  arrivals: number; departures: number; revenue: number;
}
export interface Rx { stop_sell: boolean; cta: boolean; ctd: boolean; min_stay: number }
export const NO_RX: Rx = { stop_sell: false, cta: false, ctd: false, min_stay: 1 };

/**
 * Rooms per type per night in [from, to). excludeRes leaves one reservation out
 * (used when modifying it, so it does not block itself).
 */
export async function countRooms(db: Db, pid: number, from: string, to: string, excludeRes = 0) {
  const { rows } = await db.query(
    `WITH d AS (SELECT generate_series($2::date, $3::date - 1, interval '1 day')::date AS day),
          t AS (SELECT id FROM room_types WHERE property_id = $1),
          tot AS (SELECT room_type_id, count(*)::int n FROM rooms WHERE property_id = $1 AND active GROUP BY 1),
          o AS (SELECT r.room_type_id, d.day, count(*)::int n
                  FROM room_blocks b JOIN rooms r ON r.id = b.room_id AND r.active JOIN d ON b.start_date <= d.day AND d.day < b.end_date
                 WHERE b.property_id = $1 GROUP BY 1, 2),
          rr AS (SELECT rr.* FROM reservation_rooms rr JOIN reservations re ON re.id = rr.reservation_id
                  WHERE rr.property_id = $1 AND rr.status = 'active' AND re.status = ANY($4) AND re.id <> $5
                    AND rr.arrival <= $3 AND rr.departure >= $2),
          bk AS (SELECT rr.room_type_id, d.day, count(*)::int n FROM rr JOIN d ON rr.arrival <= d.day AND d.day < rr.departure GROUP BY 1, 2),
          ar AS (SELECT room_type_id, arrival AS day, count(*)::int n FROM rr GROUP BY 1, 2),
          dp AS (SELECT room_type_id, departure AS day, count(*)::int n FROM rr GROUP BY 1, 2),
          rv AS (SELECT rr.room_type_id, n.day, sum(n.rate)::float r FROM rr JOIN reservation_nights n ON n.reservation_room_id = rr.id
                  WHERE n.day >= $2 AND n.day < $3 GROUP BY 1, 2)
     SELECT t.id AS type_id, to_char(d.day, 'YYYY-MM-DD') AS day, coalesce(tot.n, 0) total, coalesce(o.n, 0) ooo,
            coalesce(bk.n, 0) booked, coalesce(ar.n, 0) arrivals, coalesce(dp.n, 0) departures, coalesce(rv.r, 0) revenue
       FROM t CROSS JOIN d
       LEFT JOIN tot ON tot.room_type_id = t.id
       LEFT JOIN o ON o.room_type_id = t.id AND o.day = d.day
       LEFT JOIN bk ON bk.room_type_id = t.id AND bk.day = d.day
       LEFT JOIN ar ON ar.room_type_id = t.id AND ar.day = d.day
       LEFT JOIN dp ON dp.room_type_id = t.id AND dp.day = d.day
       LEFT JOIN rv ON rv.room_type_id = t.id AND rv.day = d.day`,
    [pid, from, to, HOLDING, excludeRes]);
  const out: Record<number, Record<string, DayCount>> = {};
  for (const r of rows) {
    (out[r.type_id] ||= {})[r.day] = {
      total: r.total, ooo: r.ooo, booked: r.booked, arrivals: r.arrivals, departures: r.departures,
      revenue: r.revenue, avail: r.total - r.ooo - r.booked,
    };
  }
  return out;
}

/** Restrictions per type per day in [from, to] (inclusive, so departure-day CTD is covered). */
export async function loadRestrictions(db: Db, pid: number, from: string, to: string) {
  const { rows } = await db.query(
    `SELECT room_type_id, to_char(day, 'YYYY-MM-DD') AS day, stop_sell, cta, ctd, min_stay
       FROM restrictions WHERE property_id = $1 AND day BETWEEN $2 AND $3`, [pid, from, to]);
  const m: Record<number, Record<string, Rx>> = {};
  for (const r of rows) (m[r.room_type_id] ||= {})[r.day] = r;
  return (typeId: number, day: string): Rx => m[typeId]?.[day] || NO_RX;
}

/** Returns a function giving the nightly rate of a plan + room type on a day, or null if not priced. */
export async function loadPricing(db: Db, pid: number, from: string, to: string) {
  const base = (await db.query('SELECT * FROM rate_plan_prices WHERE property_id = $1', [pid])).rows;
  const over = (await db.query(
    `SELECT rate_plan_id, room_type_id, to_char(day, 'YYYY-MM-DD') AS day, amount
       FROM daily_rates WHERE property_id = $1 AND day >= $2 AND day < $3`, [pid, from, to])).rows;
  const b: Record<string, any> = {};
  for (const x of base) b[x.rate_plan_id + '|' + x.room_type_id] = x;
  const o: Record<string, number> = {};
  for (const x of over) o[x.rate_plan_id + '|' + x.room_type_id + '|' + x.day] = x.amount;
  return {
    rate(planId: number, typeId: number, day: string): number | null {
      const k = planId + '|' + typeId;
      if (o[k + '|' + day] !== undefined) return o[k + '|' + day];
      const p = b[k];
      if (!p) return null;
      return isWeekend(day) ? p.weekend_rate : p.weekday_rate;
    },
    extraAdult(planId: number, typeId: number): number {
      return b[planId + '|' + typeId]?.extra_adult || 0;
    },
    isOverride(planId: number, typeId: number, day: string) {
      return o[planId + '|' + typeId + '|' + day] !== undefined;
    },
  };
}
