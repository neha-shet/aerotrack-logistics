import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../server/src/config/env.ts';
import { createServerApp } from '../server/src/index.ts';
import { closeDbPool, getDbPool } from '../server/src/db/pool.ts';
import { seedDatabase } from '../server/src/db/seed.ts';
import { SEED_ADMIN, SEED_PASSWORD_ADMIN } from '../server/src/db/seedData.ts';
import { closeRedisClient } from '../server/src/lib/redis.ts';

const CSRF_HEADERS = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'XMLHttpRequest',
};

function extractCookieHeader(res: Response): string {
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie') ?? ''].filter(Boolean);
  return setCookies.map((c) => c.split(';')[0]!).join('; ');
}

describe('Part 2: Security Hardening (Prod Seed, Lockout, Password Policy, Headers & Audit Log)', () => {
  let baseUrl = '';
  let closeServer: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    await seedDatabase();
    const { httpServer, io } = createServerApp({
      loginRateLimitMax: 100,
      lockoutMaxAttempts: 3,
      lockoutDurationMs: 500,
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const port = (httpServer.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
    closeServer = async () => {
      io.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    };
  });

  afterAll(async () => {
    if (closeServer) await closeServer();
    await closeRedisClient();
    await closeDbPool();
  });

  it('1. refuses demo accounts/passwords in NODE_ENV=production and seeds only env-configured admin', async () => {
    await expect(
      seedDatabase({ nodeEnv: 'production', env: {} }),
    ).rejects.toThrow(/FATAL_SEED_ERROR/);

    await expect(
      seedDatabase({
        nodeEnv: 'production',
        env: { SEED_ADMIN_EMAIL: 'ops@aerotrack.in', SEED_ADMIN_PASSWORD: 'password123' },
      }),
    ).rejects.toThrow(/FATAL_SEED_ERROR/);

    const pool = getDbPool();
    await pool.query('TRUNCATE TABLE users, hubs RESTART IDENTITY CASCADE');

    await seedDatabase({
      nodeEnv: 'production',
      env: {
        ADMIN_EMAIL: 'ops@aerotrack.in',
        ADMIN_PASSWORD: 'ProdAdmin!Bengaluru#2026',
        ADMIN_NAME: 'Ops Lead',
      },
    });

    const usersRes = await pool.query<{ email: string; role: string; must_change_password: boolean }>(
      'SELECT email, role, must_change_password FROM users',
    );
    expect(usersRes.rows).toEqual([
      { email: 'ops@aerotrack.in', role: 'ADMIN', must_change_password: true },
    ]);

    // ALLOW_DEMO_SEED=true requires env-supplied passwords (never repo passwords)
    await expect(
      seedDatabase({
        nodeEnv: 'production',
        env: {
          ADMIN_EMAIL: 'ops@aerotrack.in',
          ADMIN_PASSWORD: 'ProdAdmin!Bengaluru#2026',
          ALLOW_DEMO_SEED: 'true',
        },
      }),
    ).rejects.toThrow(/DEMO_DRIVER_PASSWORD/);

    await seedDatabase({
      nodeEnv: 'production',
      env: {
        ADMIN_EMAIL: 'ops@aerotrack.in',
        ADMIN_PASSWORD: 'ProdAdmin!Bengaluru#2026',
        ALLOW_DEMO_SEED: 'true',
        DEMO_DRIVER_PASSWORD: 'EnvDriver#Bengaluru26!',
        DEMO_CUSTOMER_PASSWORD: 'EnvCust#Bengaluru26!',
      },
    });
    const demoCountRes = await pool.query<{ c: string }>('SELECT COUNT(*) AS c FROM users');
    expect(Number(demoCountRes.rows[0]?.c ?? 0)).toBeGreaterThan(1);

    // Restore dev/test seed for remaining tests
    await seedDatabase();
  });

  it('2. temporarily locks out repeated failed logins (including unknown emails), supports admin clear, and recovers after expiry', async () => {
    // Unknown email returns the exact same 401 status and generic message as wrong password
    const unknownRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email: 'does.not.exist@aerotrack.in', password: 'WrongPassword1!' }),
    });
    expect(unknownRes.status).toBe(401);
    expect(((await unknownRes.json()) as { message: string }).message).toBe(
      'Invalid email or password.',
    );

    const targetEmail = 'ananya@example.in';
    const failRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email: targetEmail, password: 'WrongPassword1!' }),
    });
    expect(failRes.status).toBe(401);
    expect(((await failRes.json()) as { message: string }).message).toBe(
      'Invalid email or password.',
    );

    // 3rd failure from same IP triggers temporary lockout with Retry-After
    const lockRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email: targetEmail, password: 'WrongPassword1!' }),
    });
    expect(lockRes.status).toBe(429);
    expect(Number(lockRes.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    const lockBody = (await lockRes.json()) as { code: string; message: string };
    expect(lockBody.code).toBe('LOGIN_LOCKED');
    expect(lockBody.message).toBe('Too many failed login attempts. Please try again later.');

    // Even valid password is blocked during lock window
    const blockedValidRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email: targetEmail, password: 'Customer@BLR2026!' }),
    });
    expect(blockedValidRes.status).toBe(429);

    // Wait for short lockout expiry (500ms) -> real user can log in again
    await new Promise((r) => setTimeout(r, 950));
    const recoveredRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email: targetEmail, password: 'Customer@BLR2026!' }),
    });
    expect(recoveredRes.status).toBe(200);

    // Admin can explicitly clear a lockout via /admin/security/clear-lockout
    const adminLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email: SEED_ADMIN.email, password: SEED_PASSWORD_ADMIN }),
    });
    const adminCookie = extractCookieHeader(adminLogin);
    const clearRes = await fetch(`${baseUrl}/api/v1/admin/security/clear-lockout`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: adminCookie },
      body: JSON.stringify({ email: targetEmail }),
    });
    expect(clearRes.status).toBe(200);
  });

  it('3. enforces common-password policy on signup and temp-password reuse check on change-password', async () => {
    const commonSignup = await fetch(`${baseUrl}/api/v1/auth/signup`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({
        fullName: 'Kiran Rao',
        email: 'kiran.policy@example.in',
        phone: '9845077889',
        password: 'password123',
      }),
    });
    expect(commonSignup.status).toBe(400);

    // Driver with must_change_password cannot reuse temp password or pick common password
    const adminLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email: SEED_ADMIN.email, password: SEED_PASSWORD_ADMIN }),
    });
    const adminCookie = extractCookieHeader(adminLogin);

    const createDrv = await fetch(`${baseUrl}/api/v1/admin/drivers`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: adminCookie },
      body: JSON.stringify({
        fullName: 'sanjay patel',
        email: 'sanjay.policy@aerotrack.in',
        phone: '9845077112',
        vehicleType: 'TWO_WHEELER',
        vehicleNumber: 'KA-02-ZZ-9988',
        tempPassword: 'TempDriver#2026!',
      }),
    });
    expect(createDrv.status).toBe(201);

    const drvLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email: 'sanjay.policy@aerotrack.in', password: 'TempDriver#2026!' }),
    });
    const drvCookie = extractCookieHeader(drvLogin);

    const reuseRes = await fetch(`${baseUrl}/api/v1/auth/change-password`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: drvCookie },
      body: JSON.stringify({
        currentPassword: 'TempDriver#2026!',
        newPassword: 'TempDriver#2026!',
      }),
    });
    expect(reuseRes.status).toBe(400);

    const commonChange = await fetch(`${baseUrl}/api/v1/auth/change-password`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: drvCookie },
      body: JSON.stringify({
        currentPassword: 'TempDriver#2026!',
        newPassword: 'password123',
      }),
    });
    expect(commonChange.status).toBe(400);
  });

  it('4. sets Helmet CSP + security headers while preserving CSRF protection', async () => {
    const healthRes = await fetch(`${baseUrl}/api/v1/health`);
    expect(healthRes.status).toBe(200);
    const csp = healthRes.headers.get('content-security-policy') ?? '';
    expect(csp).toContain(`img-src 'self' data: blob: ${config.mapTileOrigin}`);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('photon.komoot.io');
    expect(csp).not.toContain('router.project-osrm.org');
    expect(healthRes.headers.get('x-frame-options')).toBe('DENY');
    expect(healthRes.headers.get('permissions-policy')).toContain('geolocation=(self)');
    expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');

    // CSRF still blocks state-changing requests without X-Requested-With
    const csrfBlocked = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: SEED_ADMIN.email, password: SEED_PASSWORD_ADMIN }),
    });
    expect(csrfBlocked.status).toBe(403);
  });

  it('5. records security audit logs without leaking secrets and enforces Admin RBAC on /admin/audit-logs', async () => {
    const adminLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, 'X-Forwarded-For': '203.0.113.99' },
      body: JSON.stringify({ email: SEED_ADMIN.email, password: SEED_PASSWORD_ADMIN }),
    });
    expect(adminLogin.status).toBe(200);
    const adminCookie = extractCookieHeader(adminLogin);

    const auditRes = await fetch(`${baseUrl}/api/v1/admin/audit-logs?page=1&pageSize=30`, {
      headers: { Cookie: adminCookie },
    });
    expect(auditRes.status).toBe(200);
    const body = (await auditRes.json()) as {
      logs: Array<{
        eventType: string;
        actorEmail: string | null;
        ipAddress: string | null;
        userAgent: string | null;
        targetId: string | null;
        metadata: Record<string, unknown>;
      }>;
      total: number;
    };
    expect(body.total).toBeGreaterThan(0);
    const eventTypes = new Set(body.logs.map((l) => l.eventType));
    expect(eventTypes.has('LOGIN_SUCCESS')).toBe(true);
    expect(eventTypes.has('LOGIN_FAILED')).toBe(true);
    expect(eventTypes.has('LOGIN_LOCKED')).toBe(true);
    expect(eventTypes.has('LOGIN_LOCKOUT_CLEARED')).toBe(true);
    expect(eventTypes.has('DRIVER_CREATED')).toBe(true);

    // X-Forwarded-For spoofing must NOT override client IP when trustProxy=false in non-proxy env
    expect(body.logs.some((l) => l.ipAddress === '203.0.113.99')).toBe(false);

    // Ensure zero secrets (passwords, JWTs, cookies, OTPs) in any logged field
    const serialized = JSON.stringify(body.logs);
    expect(serialized).not.toContain(SEED_PASSWORD_ADMIN);
    expect(serialized).not.toContain('TempDriver#2026!');
    expect(serialized).not.toContain('Customer@BLR2026!');
    expect(serialized).not.toContain('at_access=');
    expect(serialized).not.toContain('at_refresh=');
    expect(serialized).not.toContain('eyJhbGciOi'); // JWT prefix
    expect(serialized).not.toMatch(/"deliveryOtp"|"otp"\s*:/i);

    // Customer cannot access /admin/audit-logs
    const custLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email: 'ananya@example.in', password: 'Customer@BLR2026!' }),
    });
    const custCookie = extractCookieHeader(custLogin);
    const forbidden = await fetch(`${baseUrl}/api/v1/admin/audit-logs`, {
      headers: { Cookie: custCookie },
    });
    expect(forbidden.status).toBe(403);
  });
});
