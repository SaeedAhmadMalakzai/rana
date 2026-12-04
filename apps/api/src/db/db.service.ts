import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, QueryResultRow } from 'pg';
import { env } from '../config/env';
import { createPool, queryOne, queryRows, withTransaction } from './pool';

@Injectable()
export class DbService implements OnModuleDestroy {
  readonly pool: Pool;
  private readonly log = new Logger('Database');

  constructor() {
    const e = env();
    const url = e.NODE_ENV === 'test' && e.DATABASE_URL_TEST ? e.DATABASE_URL_TEST : e.DATABASE_URL;
    this.pool = createPool(url, e.DB_POOL_MAX, (err) => this.log.error(`Idle database connection lost: ${err.message}`));
  }

  rows<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
    return queryRows<T>(this.pool, sql, params);
  }

  one<T extends QueryResultRow>(sql: string, params: unknown[] = []): Promise<T | null> {
    return queryOne<T>(this.pool, sql, params);
  }

  tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    return withTransaction(this.pool, fn);
  }

  /** Several reads that must agree: one REPEATABLE READ, READ ONLY snapshot (DB-1). */
  snapshot<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    return withTransaction(this.pool, fn, 'REPEATABLE READ', true);
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
