import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as createSocketClient, type Socket } from 'socket.io-client';
import { createServerApp } from '../server/src/index.ts';
import { loadConfig, AuthConfigurationError } from '../server/src/config/env.ts';
import { closeDbPool, getDbPool } from '../server/src/db/pool.ts';
import { seedDatabase } from '../server/src/db/seed.ts';
import {
  SEED_ADMIN,
  SEED_CUSTOMERS,
  SEED_DRIVERS,
  SEED_ORDERS,
  SEED_PASSWORD_ADMIN,
  SEED_PASSWORD_CUSTOMER,
  SEED_PASSWORD_DRIVER,
} from '../server/src/db/seedData.ts';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');

const CSRF_HEADERS = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'XMLHttpRequest',
};

function extractCookieMap(res: Response): Record<string, string> {
  const rawList: string[] =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers.get('set-cookie')
        ? [res.headers.get('set-cookie')!]
        : [];

  const map: Record<string, string> = {};
  for (const header of rawList) {
    const [pair] = header.split(';');
    if (!pair) continue;
    const eq = pair.indexOf('=');
    if (eq === -1) continue;
    map[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim();
  }
  return map;
}

function toCookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .filter(([, v]) => Boolean(v))
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function connectAuthedSocket(
  baseUrl: string,
  cookies: Record<string, string>,
  extraHeaders?: Record<string, string>,
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = createSocketClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: {
        cookie: toCookieHeader(cookies),
        ...(extraHeaders || {}),
      },
      reconnection: false,
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error('Socket connection timed out'));
    }, 5000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', (err) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(err);
    });
  });
}

function emitWithAck<T>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Ack timeout for ${event}`)), 4000);
    const cb = (res: T) => {
      clearTimeout(timer);
      resolve(res);
    };
    if (payload === undefined) {
      socket.emit(event, cb);
    } else {
      socket.emit(event, payload, cb);
    }
  });
}

describe('Phase 2: Authentication, CSRF/CORS, Rotating Cookies, API RBAC & Socket.IO RBAC', () => {
  let baseUrl = '';
  let closeServer: () => Promise<void>;
  const createdEmails: string[] = [];

  beforeAll(async () => {
    await seedDatabase();
    const { httpServer, io } = createServerApp({ loginRateLimitMax: 50 });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const port = (httpServer.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;

    closeServer = async () => {
      io.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    };
  });

  afterAll(async () => {
    if (createdEmails.length > 0) {
      await getDbPool().query('DELETE FROM users WHERE email = ANY($1::text[])', [createdEmails]);
    }
    await closeServer();
    await closeDbPool();
  });

  async function loginAs(email: string, password: string) {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email, password }),
    });
    const body = (await res.json()) as Record<string, any>;
    const cookies = extractCookieMap(res);
    return { res, body, cookies };
  }

  it('1. sets httpOnly SameSite cookies on login and never exposes tokens in JSON body', async () => {
    const { res, body, cookies } = await loginAs(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    expect(res.status).toBe(200);
    expect(body.user.role).toBe('ADMIN');
    expect(body.token).toBeUndefined();
    expect(body.accessToken).toBeUndefined();
    expect(cookies.at_access).toBeTruthy();
    expect(cookies.at_refresh).toBeTruthy();

    const rawSetCookies = res.headers.getSetCookie().join('; ');
    expect(rawSetCookies).toMatch(/HttpOnly/i);
    expect(rawSetCookies).toMatch(/SameSite=Lax/i);

    const bad = await loginAs(SEED_ADMIN.email, 'WrongPass123!');
    expect(bad.res.status).toBe(401);
    expect(bad.body.code).toBe('INVALID_CREDENTIALS');

    const invalidInput = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email: 'not-an-email', password: '' }),
    });
    expect(invalidInput.status).toBe(400);
    expect(((await invalidInput.json()) as { code: string }).code).toBe('VALIDATION_ERROR');
  });

  it('2. enforces CSRF header and strict CORS origin allowlist on state-changing routes and sockets', async () => {
    // Missing X-Requested-With header on POST -> 403 CSRF_REQUIRED
    const noHeader = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: SEED_ADMIN.email, password: SEED_PASSWORD_ADMIN }),
    });
    expect(noHeader.status).toBe(403);
    expect(((await noHeader.json()) as { code: string }).code).toBe('CSRF_REQUIRED');

    // Disallowed cross-origin request -> 403 CORS_ORIGIN_DENIED / CSRF_ORIGIN_DENIED
    const evilOrigin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Origin: 'https://evil.example' },
      body: JSON.stringify({ email: SEED_ADMIN.email, password: SEED_PASSWORD_ADMIN }),
    });
    expect(evilOrigin.status).toBe(403);

    // Allowed frontend origin succeeds
    const validOrigin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Origin: 'http://localhost:5173' },
      body: JSON.stringify({ email: SEED_ADMIN.email, password: SEED_PASSWORD_ADMIN }),
    });
    expect(validOrigin.status).toBe(200);
    expect(validOrigin.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
  });

  it('3. enables Secure cookie flag in production and keeps demo credentials out of LoginPage', () => {
    const prodCfg = loadConfig({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
      COOKIE_SECURE: 'false', // Must still be forced true in production!
    });
    expect(prodCfg.cookieSecure).toBe(true);

    expect(() =>
      loadConfig({ NODE_ENV: 'production', JWT_ACCESS_SECRET: '', JWT_REFRESH_SECRET: '' }),
    ).toThrow(AuthConfigurationError);

    const loginSrc = fs.readFileSync(path.join(ROOT, 'apps/src/auth/LoginPage.tsx'), 'utf-8');
    for (const secret of [SEED_PASSWORD_ADMIN, SEED_PASSWORD_DRIVER, SEED_PASSWORD_CUSTOMER, SEED_ADMIN.email]) {
      expect(loginSrc).not.toContain(secret);
    }
  });

  it('4. supports customer self-signup and prevents setting role via signup payload', async () => {
    const email = `signup.${Date.now()}@example.in`;
    createdEmails.push(email);

    const res = await fetch(`${baseUrl}/api/v1/auth/signup`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({
        fullName: 'Kiran Rao',
        email,
        phone: '+91 98450 99887',
        password: 'MyStrongPassword1!',
        role: 'ADMIN',
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { user: { role: string; email: string } };
    expect(body.user.role).toBe('CUSTOMER');
    expect(body.user.email).toBe(email);
    expect(extractCookieMap(res).at_access).toBeTruthy();
  });

  it('5. rotates refresh tokens, revokes entire family on reuse, and clears session on logout', async () => {
    const first = await loginAs(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    expect(first.res.status).toBe(200);

    const refreshed = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(first.cookies) },
    });
    expect(refreshed.status).toBe(200);
    const secondCookies = extractCookieMap(refreshed);
    expect(secondCookies.at_refresh).toBeTruthy();
    expect(secondCookies.at_refresh).not.toBe(first.cookies.at_refresh);

    // Reusing old rotated refresh token must revoke the whole family
    const replay = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(first.cookies) },
    });
    expect(replay.status).toBe(401);
    expect(((await replay.json()) as { code: string }).code).toBe('TOKEN_REUSE_DETECTED');

    // Family-revoked second token must also be rejected
    const afterRevoke = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(secondCookies) },
    });
    expect(afterRevoke.status).toBe(401);

    // Clean logout revokes session
    const fresh = await loginAs(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const logoutRes = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(fresh.cookies) },
    });
    expect(logoutRes.status).toBe(200);
    const postLogoutRefresh = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(fresh.cookies) },
    });
    expect(postLogoutRefresh.status).toBe(401);
  });

  it('6. blocks driver with must_change_password on API and sockets until password is changed', async () => {
    const admin = await loginAs(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const email = `new.driver.${Date.now()}@aerotrack.in`;
    const plate = `KA-01-ZZ-${String(Math.floor(1000 + Math.random() * 8999))}`;
    createdEmails.push(email);

    const createRes = await fetch(`${baseUrl}/api/v1/admin/drivers`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(admin.cookies) },
      body: JSON.stringify({
        fullName: 'Naveen Kumar',
        email,
        phone: '+91 98452 77881',
        tempPassword: 'TempPassword1!',
        vehicleType: 'TWO_WHEELER',
        vehicleNumber: plate,
      }),
    });
    expect(createRes.status).toBe(201);

    const drvLogin = await loginAs(email, 'TempPassword1!');
    expect(drvLogin.res.status).toBe(200);
    expect(drvLogin.body.user.mustChangePassword).toBe(true);

    const blocked = await fetch(`${baseUrl}/api/v1/driver/orders`, {
      headers: { cookie: toCookieHeader(drvLogin.cookies) },
    });
    expect(blocked.status).toBe(403);
    expect(((await blocked.json()) as { code: string }).code).toBe('PASSWORD_CHANGE_REQUIRED');

    await expect(connectAuthedSocket(baseUrl, drvLogin.cookies)).rejects.toThrow(
      /PASSWORD_CHANGE_REQUIRED/,
    );

    const cpRes = await fetch(`${baseUrl}/api/v1/auth/change-password`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
      body: JSON.stringify({
        currentPassword: 'TempPassword1!',
        newPassword: 'PersonalPassword99!',
      }),
    });
    expect(cpRes.status).toBe(200);
    const cpCookies = extractCookieMap(cpRes);

    const allowed = await fetch(`${baseUrl}/api/v1/driver/orders`, {
      headers: { cookie: toCookieHeader(cpCookies) },
    });
    expect(allowed.status).toBe(200);
  });

  it('7. enforces backend RBAC across Customer, Driver, and Admin API routes', async () => {
    const admin = await loginAs(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const cust0 = await loginAs(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const driver0 = await loginAs(SEED_DRIVERS[0]!.email, SEED_PASSWORD_DRIVER);

    const cust0Order = SEED_ORDERS[0]!;
    const cust1Order = SEED_ORDERS[1]!;

    // Customer: own order 200 (with OTP); other customer order 403; /admin/*, /driver/*, /internal/health 403
    const cOwn = await fetch(`${baseUrl}/api/v1/orders/${cust0Order.id}`, {
      headers: { cookie: toCookieHeader(cust0.cookies) },
    });
    expect(cOwn.status).toBe(200);
    expect(((await cOwn.json()) as { order: { deliveryOtp?: string } }).order.deliveryOtp).toBe(
      cust0Order.deliveryOtp,
    );

    expect(
      (await fetch(`${baseUrl}/api/v1/orders/${cust1Order.id}`, {
        headers: { cookie: toCookieHeader(cust0.cookies) },
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/v1/admin/orders`, {
        headers: { cookie: toCookieHeader(cust0.cookies) },
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/v1/admin/drivers`, {
        headers: { cookie: toCookieHeader(cust0.cookies) },
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/v1/driver/orders`, {
        headers: { cookie: toCookieHeader(cust0.cookies) },
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/v1/internal/health`, {
        headers: { cookie: toCookieHeader(cust0.cookies) },
      })).status,
    ).toBe(403);

    // Driver: assigned order 200 (OTP hidden); unassigned order 403; /customer/* and /admin/* 403
    const dOwn = await fetch(`${baseUrl}/api/v1/orders/${cust0Order.id}`, {
      headers: { cookie: toCookieHeader(driver0.cookies) },
    });
    expect(dOwn.status).toBe(200);
    expect(((await dOwn.json()) as { order: { deliveryOtp?: string } }).order.deliveryOtp).toBeUndefined();

    expect(
      (await fetch(`${baseUrl}/api/v1/orders/${cust1Order.id}`, {
        headers: { cookie: toCookieHeader(driver0.cookies) },
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/v1/customer/orders`, {
        headers: { cookie: toCookieHeader(driver0.cookies) },
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${baseUrl}/api/v1/admin/drivers`, {
        headers: { cookie: toCookieHeader(driver0.cookies) },
      })).status,
    ).toBe(403);

    // Admin: hidden /internal/health verifies PostGIS + Redis
    const healthRes = await fetch(`${baseUrl}/api/v1/internal/health`, {
      headers: { cookie: toCookieHeader(admin.cookies) },
    });
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as {
      status: string;
      database: { ok: boolean };
      redis: { ok: boolean };
    };
    expect(health.status).toBe('healthy');
    expect(health.database.ok).toBe(true);
    expect(health.redis.ok).toBe(true);
  });

  it('8. rejects unauthenticated sockets and enforces strict RBAC on every Socket.IO event', async () => {
    await expect(connectAuthedSocket(baseUrl, {})).rejects.toThrow(/UNAUTHORIZED/);

    const admin = await loginAs(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const cust0 = await loginAs(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const driver0 = await loginAs(SEED_DRIVERS[0]!.email, SEED_PASSWORD_DRIVER);

    const cust0Order = SEED_ORDERS[0]!;
    const cust1Order = SEED_ORDERS[1]!;

    const [adminSock, custSock, driverSock] = await Promise.all([
      connectAuthedSocket(baseUrl, admin.cookies),
      connectAuthedSocket(baseUrl, cust0.cookies),
      connectAuthedSocket(baseUrl, driver0.cookies),
    ]);

    try {
      expect(await emitWithAck(custSock, 'order:join', { orderId: cust0Order.id })).toMatchObject({ ok: true });
      expect(await emitWithAck(custSock, 'order:join', { orderId: cust1Order.id })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
      expect(await emitWithAck(custSock, 'admin:join')).toMatchObject({ ok: false, code: 'FORBIDDEN' });
      expect(await emitWithAck(custSock, 'driver:location', { lat: 12.9716, lng: 77.5946 })).toMatchObject({ ok: false, code: 'FORBIDDEN' });

      expect(await emitWithAck(driverSock, 'order:join', { orderId: cust0Order.id })).toMatchObject({ ok: true });
      expect(await emitWithAck(driverSock, 'order:join', { orderId: cust1Order.id })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
      expect(await emitWithAck(driverSock, 'admin:join')).toMatchObject({ ok: false, code: 'FORBIDDEN' });
      expect(await emitWithAck(driverSock, 'driver:location', { lat: 37.7749, lng: -122.4194 })).toMatchObject({ ok: false, code: 'OUT_OF_SERVICE_AREA' });
      expect(
        await emitWithAck(driverSock, 'driver:location', {
          orderId: cust0Order.id,
          lat: 12.971802,
          lng: 77.64125,
          speedKmh: 28,
          headingDeg: 90,
        }),
      ).toMatchObject({ ok: true });

      expect(await emitWithAck(adminSock, 'admin:join')).toMatchObject({ ok: true, room: 'admin:all' });
      expect(await emitWithAck(adminSock, 'order:join', { orderId: cust1Order.id })).toMatchObject({ ok: true });
      expect(await emitWithAck(adminSock, 'driver:location', { lat: 12.9716, lng: 77.5946 })).toMatchObject({ ok: false, code: 'FORBIDDEN' });
    } finally {
      adminSock.disconnect();
      custSock.disconnect();
      driverSock.disconnect();
    }
  });

  it('9. rate-limits excessive login attempts with 429 RATE_LIMITED', async () => {
    const { httpServer, io } = createServerApp({ loginRateLimitMax: 3 });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const port = (httpServer.address() as AddressInfo).port;
    const rlUrl = `http://127.0.0.1:${port}/api/v1/auth/login`;

    try {
      for (let i = 0; i < 3; i++) {
        const r = await fetch(rlUrl, {
          method: 'POST',
          headers: CSRF_HEADERS,
          body: JSON.stringify({ email: SEED_ADMIN.email, password: 'bad' }),
        });
        expect(r.status).toBe(401);
      }
      const fourth = await fetch(rlUrl, {
        method: 'POST',
        headers: CSRF_HEADERS,
        body: JSON.stringify({ email: SEED_ADMIN.email, password: 'bad' }),
      });
      expect(fourth.status).toBe(429);
      expect(((await fourth.json()) as { code: string }).code).toBe('RATE_LIMITED');
    } finally {
      io.close();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });

  it('10. rejects invalid/14-digit phone numbers on signup and normalizes valid Indian numbers', async () => {
    const badRes = await fetch(`${baseUrl}/api/v1/auth/signup`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({
        fullName: 'rohan sharma',
        email: 'rohan.phone@example.in',
        phone: '98450123456789',
        password: 'Password@123',
      }),
    });
    expect(badRes.status).toBe(400);

    const badPrefixRes = await fetch(`${baseUrl}/api/v1/auth/signup`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({
        fullName: 'rohan sharma',
        email: 'rohan.phone2@example.in',
        phone: '4845012345',
        password: 'Password@123',
      }),
    });
    expect(badPrefixRes.status).toBe(400);

    const goodRes = await fetch(`${baseUrl}/api/v1/auth/signup`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({
        fullName: 'rohan sharma',
        email: 'Rohan.Good@Example.IN',
        phone: '9845099887',
        password: 'Password@123',
      }),
    });
    expect(goodRes.status).toBe(201);
    const body = (await goodRes.json()) as {
      user: { fullName: string; email: string; phone: string };
    };
    expect(body.user.fullName).toBe('Rohan Sharma');
    expect(body.user.email).toBe('rohan.good@example.in');
    expect(body.user.phone).toBe('+91 98450 99887');
  });
});
