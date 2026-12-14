// npm run seed            -> load demo data if the database is empty
// npm run seed -- --reset -> DROP all PMS tables, recreate and load demo data
import { Pool } from 'pg';
import { readFileSync } from 'fs';
import { join } from 'path';
import { seedIfEmpty } from './seed';
import './db.service';

(async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL || 'postgres://pms:pms@localhost:5432/pms' });
  if (process.argv.includes('--reset')) {
    await pool.query(`DROP TABLE IF EXISTS audit_log, reservation_nights, reservation_rooms, reservations, room_blocks, restrictions,
      daily_rates, rate_plan_prices, rate_plans, rooms, room_types, user_properties, users, properties CASCADE`);
    console.log('Tables dropped');
  }
  await pool.query(readFileSync(join(__dirname, 'schema.sql'), 'utf8'));
  await seedIfEmpty(pool, console);
  await pool.end();
})().catch((e) => { console.error(e); process.exit(1); });
