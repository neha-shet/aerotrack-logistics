import pg from 'pg';
import { config } from '../config/env.ts';

const { Pool } = pg;

let pool: pg.Pool | null = null;

export function getDbPool(): pg.Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: config.databaseUrl,
      max: 20,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return pool;
}

export async function checkDbHealth(): Promise<{ ok: boolean; postgisVersion?: string; error?: string }> {
  try {
    const db = getDbPool();
    const res = await db.query<{ postgis_version: string }>('SELECT PostGIS_Version() AS postgis_version');
    return { ok: true, postgisVersion: res.rows[0]?.postgis_version };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function closeDbPool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
