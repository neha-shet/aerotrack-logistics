import { spawn } from 'node:child_process';
import net from 'node:net';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const { Client } = pg;

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to get free port'));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(url: string, timeoutMs = 20_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still starting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

describe('Render Startup Bootstrap (RUN_MIGRATIONS_ON_START=true)', () => {
  const baseDbUrl =
    process.env.DATABASE_URL ?? 'postgres://postgres:postgrespassword@localhost:5432/aerotrack_test';
  const adminUrl = new URL(baseDbUrl);
  adminUrl.pathname = '/postgres';
  const bootstrapDbName = 'aerotrack_bootstrap_test';
  const bootstrapDbUrl = new URL(baseDbUrl);
  bootstrapDbUrl.pathname = `/${bootstrapDbName}`;

  beforeAll(async () => {
    const client = new Client({ connectionString: adminUrl.toString() });
    await client.connect();
    await client.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [bootstrapDbName],
    );
    await client.query(`DROP DATABASE IF EXISTS ${bootstrapDbName}`);
    await client.query(`CREATE DATABASE ${bootstrapDbName}`);
    await client.end();
  });

  afterAll(async () => {
    const client = new Client({ connectionString: adminUrl.toString() });
    await client.connect();
    await client.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [bootstrapDbName],
    );
    await client.query(`DROP DATABASE IF EXISTS ${bootstrapDbName}`);
    await client.end();
  });

  it('bootstraps an empty database on first start and is idempotent on second start', async () => {
    const port1 = await getFreePort();
    const env1: NodeJS.ProcessEnv = {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port1),
      COOKIE_SECURE: 'false',
      CLIENT_ORIGIN: `http://127.0.0.1:${port1}`,
      API_ORIGIN: `http://127.0.0.1:${port1}`,
      DATABASE_URL: bootstrapDbUrl.toString(),
      REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
      JWT_ACCESS_SECRET: 'bootstrap-test-access-secret-min-32-chars',
      JWT_REFRESH_SECRET: 'bootstrap-test-refresh-secret-min-32-chars',
      RUN_MIGRATIONS_ON_START: 'true',
      ADMIN_EMAIL: 'ops-bootstrap@aerotrack.in',
      ADMIN_PASSWORD: 'Bootstrap@Admin!2026',
      ALLOW_DEMO_SEED: 'false',
    };

    const child1 = spawn(process.execPath, ['server/dist/index.js'], {
      env: env1,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs1 = '';
    child1.stdout?.on('data', (d) => {
      logs1 += d.toString();
    });
    child1.stderr?.on('data', (d) => {
      logs1 += d.toString();
    });

    try {
      await waitForHealth(`http://127.0.0.1:${port1}/api/v1/health`);
    } finally {
      child1.kill('SIGTERM');
      await new Promise((r) => child1.once('exit', r));
    }

    expect(logs1).toContain('migrations complete');
    expect(logs1).toContain('created initial admin account');
    expect(logs1).toContain('demo seed skipped');

    const db = new Client({ connectionString: bootstrapDbUrl.toString() });
    await db.connect();
    const users1 = await db.query<{
      id: string;
      role: string;
      email: string;
      password_hash: string;
      created_at: Date;
    }>('SELECT id, role, email, password_hash, created_at FROM users');
    const hubs1 = await db.query<{ c: number }>('SELECT COUNT(*)::int AS c FROM hubs');
    expect(users1.rows).toHaveLength(1);
    expect(users1.rows[0]!.role).toBe('ADMIN');
    expect(users1.rows[0]!.email).toBe('ops-bootstrap@aerotrack.in');
    expect(hubs1.rows[0]!.c).toBe(8);
    const firstAdminHash = users1.rows[0]!.password_hash;
    const firstCreatedAt = users1.rows[0]!.created_at.toISOString();

    // Second start on the already-bootstrapped DB: must change nothing
    const port2 = await getFreePort();
    const env2: NodeJS.ProcessEnv = {
      ...env1,
      PORT: String(port2),
      CLIENT_ORIGIN: `http://127.0.0.1:${port2}`,
      API_ORIGIN: `http://127.0.0.1:${port2}`,
    };
    const child2 = spawn(process.execPath, ['server/dist/index.js'], {
      env: env2,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs2 = '';
    child2.stdout?.on('data', (d) => {
      logs2 += d.toString();
    });
    child2.stderr?.on('data', (d) => {
      logs2 += d.toString();
    });

    try {
      await waitForHealth(`http://127.0.0.1:${port2}/api/v1/health`);
    } finally {
      child2.kill('SIGTERM');
      await new Promise((r) => child2.once('exit', r));
    }

    expect(logs2).toContain('migrations complete (0 applied)');
    expect(logs2).toContain('admin already exists, skipped admin creation');

    const users2 = await db.query<{
      password_hash: string;
      created_at: Date;
    }>('SELECT password_hash, created_at FROM users');
    expect(users2.rows).toHaveLength(1);
    expect(users2.rows[0]!.password_hash).toBe(firstAdminHash);
    expect(users2.rows[0]!.created_at.toISOString()).toBe(firstCreatedAt);
    await db.end();
  }, 45_000);
});
