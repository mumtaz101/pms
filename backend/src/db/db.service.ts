import { Injectable, OnModuleDestroy, OnModuleInit, Logger } from '@nestjs/common';
import { Pool, PoolClient, types } from 'pg';
import { readFileSync } from 'fs';
import { join } from 'path';
import { seedIfEmpty } from './seed';

// Return DATE columns as 'YYYY-MM-DD' strings and NUMERIC as numbers.
types.setTypeParser(1082, (v) => v);
types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
types.setTypeParser(20, (v) => Number(v));

export type Db = Pick<PoolClient, 'query'>;

@Injectable()
export class DbService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Db');
  readonly pool = new Pool({
    connectionString: process.env.DATABASE_URL || 'postgres://pms:pms@localhost:5432/pms',
  });

  async onModuleInit() {
    // Wait for Postgres (docker compose may start us first).
    for (let i = 0; i < 30; i++) {
      try { await this.pool.query('SELECT 1'); break; } catch (e) {
        if (i === 29) throw e;
        this.log.warn('Waiting for database...');
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
    await this.pool.query(readFileSync(join(__dirname, 'schema.sql'), 'utf8'));
    if (process.env.SEED !== 'false') await seedIfEmpty(this.pool, this.log);
  }

  async onModuleDestroy() { await this.pool.end(); }

  async q<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    return (await this.pool.query(sql, params)).rows as T[];
  }

  async one<T = any>(sql: string, params: any[] = []): Promise<T | undefined> {
    return (await this.q<T>(sql, params))[0];
  }

  async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    const c = await this.pool.connect();
    try {
      await c.query('BEGIN');
      const r = await fn(c);
      await c.query('COMMIT');
      return r;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
}
