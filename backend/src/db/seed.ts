import { Pool } from 'pg';
import * as bcrypt from 'bcryptjs';
import { addDays, nightsOf, round2 } from '../common/dates';
import { ROLE_PRESETS } from '../auth/permissions';
import { loadPricing } from '../availability/inventory';

type Log = { log: (m: string) => void };

const NAMES = ['Ahmed Khan', 'Sara Malik', 'Omar Farooq', 'Hira Baig', 'Zara Ali', 'Imran Shah', 'Ayesha Raza', 'Bilal Ahmed',
  'Fatima Noor', 'Usman Tariq', 'Mark Davis', 'Chen Li', 'J. Meyer', 'Nadia Hussain', 'Kamran Akmal', 'Sana Javed',
  'Ali Haider', 'Maryam Qureshi', 'Hamza Sheikh', 'Rabia Anwar', 'David Brown', 'Yasir Mehmood', 'Mehwish Iqbal'];
const SOURCES = ['Direct', 'Booking.com', 'Walk-in', 'Company', 'Expedia', 'Agent', 'Agoda', 'Direct', 'Phone'];

/** Fills an empty database with two demo properties, users, rooms, rates and ~2 months of bookings. */
export async function seedIfEmpty(pool: Pool, log: Log) {
  const { rows } = await pool.query('SELECT count(*)::int n FROM properties');
  if (rows[0].n > 0) return;
  log.log('Empty database: loading demo data');
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const bd = process.env.SEED_BUSINESS_DATE || new Date().toISOString().slice(0, 10);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];

    // ---- users ----
    const hash = await bcrypt.hash('demo123', 10);
    const user = async (email: string, name: string, admin = false) =>
      (await c.query('INSERT INTO users (email, name, password_hash, is_admin) VALUES ($1,$2,$3,$4) RETURNING id', [email, name, hash, admin])).rows[0].id;
    await user('admin@demohotel.pk', 'Admin', true);
    const bilal = await user('bilal@demohotel.pk', 'Bilal (Reservations)');
    const sara = await user('sara@demohotel.pk', 'Sara (Front Office)');
    const dm = await user('manager@demohotel.pk', 'Usman (Duty Manager)');

    const props = [
      { code: 'DHL', name: 'Demo Hotel Lahore', city: 'Lahore', types: [
        { code: 'DK', name: 'Deluxe King', rate: 18000, color: '#2563eb', a: 2, ch: 1, o: 3, rooms: [...range(101, 110), ...range(201, 210)] },
        { code: 'TW', name: 'Twin', rate: 16500, color: '#0d9488', a: 2, ch: 1, o: 3, rooms: range(301, 315) },
        { code: 'EX', name: 'Executive Suite', rate: 32000, color: '#7c3aed', a: 3, ch: 1, o: 3, rooms: range(401, 408) },
        { code: 'FS', name: 'Family Suite', rate: 40000, color: '#db2777', a: 2, ch: 2, o: 4, rooms: range(501, 505) },
      ] },
      { code: 'DHI', name: 'Demo Hotel Islamabad', city: 'Islamabad', types: [
        { code: 'DK', name: 'Deluxe King', rate: 20000, color: '#2563eb', a: 2, ch: 1, o: 3, rooms: range(101, 110) },
        { code: 'TW', name: 'Twin', rate: 18000, color: '#0d9488', a: 2, ch: 1, o: 3, rooms: range(201, 206) },
        { code: 'EX', name: 'Executive Suite', rate: 35000, color: '#7c3aed', a: 3, ch: 1, o: 3, rooms: range(301, 304) },
      ] },
    ];
    const PLANS = [
      { code: 'BAR', name: 'BAR · Room only', meal: 'RO', f: 1, pol: 'Free cancel 48h', ref: true },
      { code: 'BB', name: 'Bed & breakfast', meal: 'BB', f: 1.12, pol: 'Free cancel 48h · breakfast for 2', ref: true },
      { code: 'CORP', name: 'Corporate (CORP-15)', meal: 'BB', f: 0.85, pol: 'Company billing · contract rate', ref: true },
      { code: 'NRF', name: 'Non-refundable', meal: 'RO', f: 0.9, pol: 'Prepaid, no refund', ref: false },
    ];
    const r100 = (n: number) => Math.round(n / 100) * 100;

    for (const [pi, P] of props.entries()) {
      const pid = (await c.query(
        'INSERT INTO properties (code, name, city, business_date) VALUES ($1,$2,$3,$4) RETURNING id', [P.code, P.name, P.city, bd])).rows[0].id;
      await c.query('INSERT INTO user_properties (user_id, property_id, role, permissions) VALUES ($1,$2,$3,$4)', [bilal, pid, 'reservations', ROLE_PRESETS.reservations]);
      await c.query('INSERT INTO user_properties (user_id, property_id, role, permissions) VALUES ($1,$2,$3,$4)', [dm, pid, 'duty_manager', ROLE_PRESETS.duty_manager]);
      if (pi === 0) await c.query('INSERT INTO user_properties (user_id, property_id, role, permissions) VALUES ($1,$2,$3,$4)', [sara, pid, 'front_office', ROLE_PRESETS.front_office]);

      const typeIds: Record<string, number> = {};
      const rooms: { id: number; type: number; no: number }[] = [];
      for (const [i, t] of P.types.entries()) {
        const id = (await c.query(
          `INSERT INTO room_types (property_id, code, name, max_adults, max_children, max_occupancy, color, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [pid, t.code, t.name, t.a, t.ch, t.o, t.color, i])).rows[0].id;
        typeIds[t.code] = id;
        for (const no of t.rooms) {
          const rid = (await c.query(
            'INSERT INTO rooms (property_id, room_type_id, number, floor, hk_status) VALUES ($1,$2,$3,$4,$5) RETURNING id',
            [pid, id, String(no), String(Math.floor(no / 100)), pick(['clean', 'clean', 'dirty', 'inspected', 'clean'])])).rows[0].id;
          rooms.push({ id: rid, type: id, no });
        }
      }
      const planIds: Record<string, number> = {};
      for (const [i, p] of PLANS.entries()) {
        const id = (await c.query(
          `INSERT INTO rate_plans (property_id, code, name, meal_plan, cancel_policy, refundable, sort_order)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [pid, p.code, p.name, p.meal, p.pol, p.ref, i])).rows[0].id;
        planIds[p.code] = id;
        for (const t of P.types) {
          const wd = r100(t.rate * p.f);
          await c.query(
            `INSERT INTO rate_plan_prices (property_id, rate_plan_id, room_type_id, weekday_rate, weekend_rate, extra_adult)
             VALUES ($1,$2,$3,$4,$5,$6)`, [pid, id, typeIds[t.code], wd, r100(wd * 1.1), 3000]);
        }
      }
      // Peak season: +20% on BAR and BB for 11 nights starting in 8 days.
      for (const d of nightsOf(addDays(bd, 8), addDays(bd, 19))) for (const t of P.types) for (const code of ['BAR', 'BB']) {
        const p = PLANS.find((x) => x.code === code)!;
        await c.query('INSERT INTO daily_rates (property_id, rate_plan_id, room_type_id, day, amount) VALUES ($1,$2,$3,$4,$5)',
          [pid, planIds[code], typeIds[t.code], d, r100(t.rate * p.f * 1.2)]);
      }
      // Restrictions
      const rx = (code: string, d: string, f: string, v: any) => typeIds[code] && c.query(
        `INSERT INTO restrictions (property_id, room_type_id, day, ${f}) VALUES ($1,$2,$3,$4)
         ON CONFLICT (room_type_id, day) DO UPDATE SET ${f} = EXCLUDED.${f}`, [pid, typeIds[code], d, v]);
      for (const t of P.types) { await rx(t.code, addDays(bd, 10), 'min_stay', 2); await rx(t.code, addDays(bd, 17), 'min_stay', 2); }
      await rx('FS', addDays(bd, 17), 'stop_sell', true);
      await rx('TW', addDays(bd, 17), 'cta', true);
      await rx('EX', addDays(bd, 11), 'cta', true);
      await rx('DK', addDays(bd, 18), 'ctd', true);

      // Out of order
      const byNo = (no: number) => rooms.find((r) => r.no === no);
      const ooo = [[pi ? 203 : 305, 3, 8, 'AC compressor repair'], [pi ? 104 : 503, 10, 14, 'Bathroom renovation'], [208, 5, 7, 'Carpet replacement']] as const;
      const blocks: { room: number; a: string; b: string }[] = [];
      for (const [no, a, b, why] of ooo) {
        const r = byNo(no); if (!r) continue;
        await c.query('INSERT INTO room_blocks (property_id, room_id, start_date, end_date, reason) VALUES ($1,$2,$3,$4,$5)',
          [pid, r.id, addDays(bd, a), addDays(bd, b), why]);
        blocks.push({ room: r.id, a: addDays(bd, a), b: addDays(bd, b) });
      }

      // Bookings: walk each room from 5 days ago to 60 days ahead.
      const pricing = await loadPricing(c, pid, addDays(bd, -10), addDays(bd, 80));
      const busy: Record<number, [string, string][]> = {};
      const free = (room: number, a: string, b: string) =>
        !(busy[room] || []).some(([x, y]) => x < b && a < y) && !blocks.some((k) => k.room === room && k.a < b && a < k.b);
      let resNo = 10001 + pi * 50000;
      for (const r of rooms) {
        let d = -3 - Math.floor(rnd() * 3);
        while (d < 60) {
          const day = addDays(bd, d);
          const wd = new Date(day + 'T00:00:00Z').getUTCDay();
          const p = 0.28 + (wd === 5 || wd === 6 ? 0.2 : 0) + (d >= 8 && d < 19 ? 0.3 : 0) - (d > 40 ? 0.15 : 0);
          if (rnd() < p) {
            let L = 2 + Math.floor(rnd() * 4); if (rnd() < 0.15) L += 3;
            let e = d + L;
            while (e > d + 1 && !free(r.id, day, addDays(bd, e))) e--;
            const dep = addDays(bd, e);
            if (free(r.id, day, dep)) {
              (busy[r.id] ||= []).push([day, dep]);
              const status = dep <= bd ? 'checked_out' : day <= bd ? 'in_house' : rnd() < 0.12 ? 'tentative' : 'confirmed';
              const source = pick(SOURCES);
              const plan = source === 'Company' ? 'CORP' : pick(['BAR', 'BB', 'BAR', 'NRF']);
              const adults = 1 + Math.floor(rnd() * 2);
              const nights = nightsOf(day, dep).map((n) => ({ day: n, rate: pricing.rate(planIds[plan], r.type, n)! }));
              const room_total = round2(nights.reduce((s, n) => s + n.rate, 0));
              const sc = round2(room_total * 0.1), tax = round2((room_total + sc) * 0.16);
              const name = source === 'Company' ? pick(['NBP Corporate', 'Engro Corp', 'Systems Ltd', 'Jazz']) + ' · ' + pick(NAMES) : pick(NAMES);
              const unassigned = status === 'confirmed' && d > 20 && rnd() < 0.15;
              const res = (await c.query(
                `INSERT INTO reservations (property_id, res_no, status, guest_name, phone, source, company, arrival, departure,
                                           room_total, service_total, tax_total, grand_total)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
                [pid, 'R-' + resNo++, status, name, '+92 3' + String(Math.floor(rnd() * 1e9)).padStart(9, '0'), source,
                  source === 'Company' ? name.split(' · ')[0] : null, day, dep, room_total, sc, tax, round2(room_total + sc + tax)])).rows[0].id;
              const line = (await c.query(
                `INSERT INTO reservation_rooms (reservation_id, property_id, room_type_id, room_id, rate_plan_id, arrival, departure, adults, room_total)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
                [res, pid, r.type, unassigned ? null : r.id, planIds[plan], day, dep, adults, room_total])).rows[0].id;
              for (const n of nights) await c.query('INSERT INTO reservation_nights VALUES ($1,$2,$3)', [line, n.day, n.rate]);
              d = e + (rnd() < 0.5 ? 0 : 1);
              continue;
            }
          }
          d++;
        }
      }
      await c.query('UPDATE properties SET next_res_no = $2 WHERE id = $1', [pid, resNo]);
    }
    await c.query('COMMIT');
    log.log('Demo data loaded. Sign in as admin@demohotel.pk / demo123');
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}

function range(a: number, b: number) { const r: number[] = []; for (let i = a; i <= b; i++) r.push(i); return r; }
