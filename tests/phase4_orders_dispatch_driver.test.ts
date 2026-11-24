import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BENGALURU_HUBS, formatDisplayName } from '@aerotrack/shared';
import { createServerApp } from '../server/src/index.ts';
import { runMigrations } from '../server/src/db/migrate.ts';
import { seedDatabase } from '../server/src/db/seed.ts';
import { closeDbPool, getDbPool } from '../server/src/db/pool.ts';
import { closeRedisClient } from '../server/src/lib/redis.ts';
import {
  SEED_ADMIN,
  SEED_CUSTOMERS,
  SEED_DRIVERS,
  SEED_PASSWORD_ADMIN,
  SEED_PASSWORD_CUSTOMER,
  SEED_PASSWORD_DRIVER,
} from '../server/src/db/seedData.ts';

const CSRF_HEADERS = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'XMLHttpRequest',
  Origin: 'http://localhost:5173',
};

function extractCookies(res: Response): Record<string, string> {
  const map: Record<string, string> = {};
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers.get('set-cookie')?.split(/,(?=\s*[a-zA-Z0-9_-]+=)/) ?? [];
  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0]?.trim();
    if (!firstPart) continue;
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx === -1) continue;
    map[firstPart.slice(0, eqIdx).trim()] = firstPart.slice(eqIdx + 1).trim();
  }
  return map;
}

function toCookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

describe('Phase 4: Order Creation, Concurrency Locking, State Machine, OTP Lockout & Driver Controls', () => {
  let baseUrl = '';
  let closeServer: () => Promise<void>;
  const createdOrderIds: string[] = [];
  const createdUserEmails: string[] = [];

  async function loginAs(email: string, password: string) {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email, password }),
    });
    const cookies = extractCookies(res);
    const body = (await res.json()) as { user?: { id: string; role: string; email: string } };
    return { status: res.status, cookies, body };
  }

  async function placeCustomerOrder(customerCookies: Record<string, string>) {
    const pickup = BENGALURU_HUBS[0]!; // Indiranagar
    const drop = BENGALURU_HUBS[1]!; // Koramangala
    const res = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(customerCookies) },
      body: JSON.stringify({
        pickupAddress: pickup.address,
        pickupLat: pickup.lat,
        pickupLng: pickup.lng,
        dropAddress: drop.address,
        dropLat: drop.lat,
        dropLng: drop.lng,
        packageType: 'PARCEL',
        notes: 'Phase 4 integration test order',
      }),
    });
    const body = (await res.json()) as {
      order?: {
        id: string;
        orderNumber: string;
        status: string;
        priceInr: number;
        distanceKm: number;
        deliveryOtp?: string;
      };
      code?: string;
      message?: string;
    };
    if (body.order?.id) {
      createdOrderIds.push(body.order.id);
    }
    return { status: res.status, body };
  }

  beforeAll(async () => {
    await runMigrations();
    await seedDatabase();
    const { httpServer, io } = createServerApp({ loginRateLimitMax: 200 });
    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    closeServer = async () => {
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    };
  });

  afterAll(async () => {
    const pool = getDbPool();
    if (createdOrderIds.length > 0) {
      await pool.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdUserEmails.length > 0) {
      await pool.query(`DELETE FROM users WHERE email = ANY($1::text[])`, [createdUserEmails]);
    }
    // Restore seeded driver online flags cleanly
    await seedDatabase();
    if (closeServer) await closeServer();
    await closeRedisClient();
    await closeDbPool();
  });

  it('1. rejects a client-supplied price and computes fare, distance, and hash-only OTP on the server', async () => {
    const cust = await loginAs(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const pickup = BENGALURU_HUBS[0]!;
    const drop = BENGALURU_HUBS[2]!;

    // Reject client-supplied priceInr
    const badPriceRes = await fetch(`${baseUrl}/api/v1/orders`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(cust.cookies) },
      body: JSON.stringify({
        pickupAddress: pickup.address,
        pickupLat: pickup.lat,
        pickupLng: pickup.lng,
        dropAddress: drop.address,
        dropLat: drop.lat,
        dropLng: drop.lng,
        packageType: 'PARCEL',
        priceInr: 1,
      }),
    });
    expect(badPriceRes.status).toBe(400);
    const badBody = (await badPriceRes.json()) as { code: string; message: string };
    expect(badBody.code).toBe('CLIENT_COMPUTED_FIELD_FORBIDDEN');
    expect(badBody.message).toBeTruthy();

    // Valid order creation computes price & OTP strictly on server
    const { status, body } = await placeCustomerOrder(cust.cookies);
    expect(status).toBe(201);
    expect(body.order?.status).toBe('PLACED');
    expect(body.order?.priceInr).toBeGreaterThan(50);
    expect(body.order?.distanceKm).toBeGreaterThan(0);
    expect(body.order?.deliveryOtp).toMatch(/^\d{4}$/);

    // Verify PostgreSQL stores ONLY delivery_otp_hash (delivery_otp_plain column dropped)
    const colCheck = await getDbPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_name = 'orders' AND column_name = 'delivery_otp_plain'`,
    );
    expect(colCheck.rows).toHaveLength(0);
  });

  it('2. rejects assigning a second active order to a busy driver and rejects offline toggle while active', async () => {
    const admin = await loginAs(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const cust = await loginAs(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const busyDriver = SEED_DRIVERS[0]!; // Arjun Rao already has active AT-BLR-1001

    const { body } = await placeCustomerOrder(cust.cookies);
    const orderId = body.order!.id;

    const assignRes = await fetch(`${baseUrl}/api/v1/admin/orders/${orderId}/assign`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(admin.cookies) },
      body: JSON.stringify({ driverId: busyDriver.id }),
    });
    expect(assignRes.status).toBe(409);
    const assignBody = (await assignRes.json()) as { code: string; message: string };
    expect(assignBody.code).toBe('DRIVER_BUSY');
    expect(assignBody.message).toBeTruthy();

    // Busy driver cannot toggle offline while holding active order
    const drvLogin = await loginAs(busyDriver.email, SEED_PASSWORD_DRIVER);
    const offlineRes = await fetch(`${baseUrl}/api/v1/driver/availability`, {
      method: 'PATCH',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
      body: JSON.stringify({ isOnline: false }),
    });
    expect(offlineRes.status).toBe(409);
    const offlineBody = (await offlineRes.json()) as { code: string };
    expect(offlineBody.code).toBe('ACTIVE_ORDER_IN_PROGRESS');
  });

  it('3. serializes two simultaneous assignments of the same order so exactly one succeeds', async () => {
    const admin = await loginAs(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const cust = await loginAs(SEED_CUSTOMERS[1]!.email, SEED_PASSWORD_CUSTOMER);

    // Seed drivers 3 (Kavya) and 4 (Rohan) are both online and idle
    const driverA = SEED_DRIVERS[3]!;
    const driverB = SEED_DRIVERS[4]!;

    const { body } = await placeCustomerOrder(cust.cookies);
    const orderId = body.order!.id;

    const [resA, resB] = await Promise.all([
      fetch(`${baseUrl}/api/v1/admin/orders/${orderId}/assign`, {
        method: 'POST',
        headers: { ...CSRF_HEADERS, cookie: toCookieHeader(admin.cookies) },
        body: JSON.stringify({ driverId: driverA.id }),
      }),
      fetch(`${baseUrl}/api/v1/admin/orders/${orderId}/assign`, {
        method: 'POST',
        headers: { ...CSRF_HEADERS, cookie: toCookieHeader(admin.cookies) },
        body: JSON.stringify({ driverId: driverB.id }),
      }),
    ]);

    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const failedBody = (await (resA.status === 409 ? resA : resB).json()) as {
      code: string;
      message: string;
    };
    expect(failedBody.code).toBe('ORDER_ALREADY_ASSIGNED');

    // Cleanly decline so the driver is idle again for subsequent tests
    const winnerBody = (await (resA.status === 200 ? resA : resB).json()) as {
      order: { driverId: string };
    };
    const winnerEmail = winnerBody.order.driverId === driverA.id ? driverA.email : driverB.email;
    const winnerLogin = await loginAs(winnerEmail, SEED_PASSWORD_DRIVER);
    const declineRes = await fetch(`${baseUrl}/api/v1/orders/${orderId}/transition`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(winnerLogin.cookies) },
      body: JSON.stringify({ toStatus: 'PLACED' }),
    });
    expect(declineRes.status).toBe(200);
    const declined = (await declineRes.json()) as { order: { status: string; driverId: string | null } };
    expect(declined.order.status).toBe('PLACED');
    expect(declined.order.driverId).toBeNull();
  });

  it('4. rejects invalid state transitions with {code, message} and rejects cancelling after PICKED_UP', async () => {
    const admin = await loginAs(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const cust = await loginAs(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const idleDriver = SEED_DRIVERS[3]!; // Kavya
    const drvLogin = await loginAs(idleDriver.email, SEED_PASSWORD_DRIVER);

    const { body } = await placeCustomerOrder(cust.cookies);
    const orderId = body.order!.id;
    const otp = body.order!.deliveryOtp!;

    // Assign -> Kavya
    const assignRes = await fetch(`${baseUrl}/api/v1/admin/orders/${orderId}/assign`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(admin.cookies) },
      body: JSON.stringify({ driverId: idleDriver.id }),
    });
    expect(assignRes.status).toBe(200);

    // Invalid jump: ASSIGNED -> PICKED_UP must fail with 422 { code, message }
    const badJump = await fetch(`${baseUrl}/api/v1/orders/${orderId}/transition`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
      body: JSON.stringify({ toStatus: 'PICKED_UP' }),
    });
    expect(badJump.status).toBe(422);
    const badJumpBody = (await badJump.json()) as { code: string; message: string };
    expect(badJumpBody.code).toBe('INVALID_STATE_TRANSITION');
    expect(typeof badJumpBody.message).toBe('string');

    // Valid step-by-step up to PICKED_UP (plus idempotency check on ACCEPTED)
    for (const nextStatus of ['ACCEPTED', 'ACCEPTED', 'ARRIVED_AT_PICKUP', 'PICKED_UP']) {
      const r = await fetch(`${baseUrl}/api/v1/orders/${orderId}/transition`, {
        method: 'POST',
        headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
        body: JSON.stringify({ toStatus: nextStatus }),
      });
      expect(r.status).toBe(200);
    }

    // Customer cancel AFTER PICKED_UP -> 422 INVALID_STATE_TRANSITION
    const custCancelAfterPickup = await fetch(`${baseUrl}/api/v1/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(cust.cookies) },
      body: JSON.stringify({ reason: 'Too late' }),
    });
    expect(custCancelAfterPickup.status).toBe(422);
    expect(((await custCancelAfterPickup.json()) as { code: string }).code).toBe(
      'INVALID_STATE_TRANSITION',
    );

    // Admin cancel AFTER PICKED_UP -> 422 INVALID_STATE_TRANSITION
    const adminCancelAfterPickup = await fetch(`${baseUrl}/api/v1/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(admin.cookies) },
      body: JSON.stringify({ reason: 'Admin attempt after pickup' }),
    });
    expect(adminCancelAfterPickup.status).toBe(422);
    expect(((await adminCancelAfterPickup.json()) as { code: string }).code).toBe(
      'INVALID_STATE_TRANSITION',
    );

    // Finish cleanly to IN_TRANSIT -> DELIVERED with valid OTP
    expect(
      (
        await fetch(`${baseUrl}/api/v1/orders/${orderId}/transition`, {
          method: 'POST',
          headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
          body: JSON.stringify({ toStatus: 'IN_TRANSIT' }),
        })
      ).status,
    ).toBe(200);

    const completeRes = await fetch(`${baseUrl}/api/v1/orders/${orderId}/complete`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
      body: JSON.stringify({ otp }),
    });
    expect(completeRes.status).toBe(200);
    const completed = (await completeRes.json()) as { order: { status: string; events: unknown[] } };
    expect(completed.order.status).toBe('DELIVERED');
    expect(completed.order.events.length).toBeGreaterThanOrEqual(7);
  });

  it('5. rejects wrong OTP up to 5 times and locks out the 6th attempt with 429 OTP_LOCKED', async () => {
    const admin = await loginAs(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const cust = await loginAs(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const idleDriver = SEED_DRIVERS[4]!; // Rohan
    const drvLogin = await loginAs(idleDriver.email, SEED_PASSWORD_DRIVER);

    const { body } = await placeCustomerOrder(cust.cookies);
    const orderId = body.order!.id;
    const realOtp = body.order!.deliveryOtp!;
    const wrongOtp = realOtp === '0000' ? '9999' : '0000';

    expect(
      (
        await fetch(`${baseUrl}/api/v1/admin/orders/${orderId}/assign`, {
          method: 'POST',
          headers: { ...CSRF_HEADERS, cookie: toCookieHeader(admin.cookies) },
          body: JSON.stringify({ driverId: idleDriver.id }),
        })
      ).status,
    ).toBe(200);

    for (const nextStatus of ['ACCEPTED', 'ARRIVED_AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT']) {
      expect(
        (
          await fetch(`${baseUrl}/api/v1/orders/${orderId}/transition`, {
            method: 'POST',
            headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
            body: JSON.stringify({ toStatus: nextStatus }),
          })
        ).status,
      ).toBe(200);
    }

    // Attempts 1..5 with wrong OTP -> 400 INVALID_OTP
    for (let attempt = 1; attempt <= 5; attempt++) {
      const res = await fetch(`${baseUrl}/api/v1/orders/${orderId}/complete`, {
        method: 'POST',
        headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
        body: JSON.stringify({ otp: wrongOtp }),
      });
      expect(res.status).toBe(400);
      const errBody = (await res.json()) as { code: string };
      expect(errBody.code).toBe('INVALID_OTP');
    }

    // Attempt 6 (even with the real OTP) -> 429 OTP_LOCKED
    const lockedRes = await fetch(`${baseUrl}/api/v1/orders/${orderId}/complete`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
      body: JSON.stringify({ otp: realOtp }),
    });
    expect(lockedRes.status).toBe(429);
    expect(((await lockedRes.json()) as { code: string }).code).toBe('OTP_LOCKED');
  });

  it('6. prevents a customer from reading or cancelling another customer order', async () => {
    const cust0 = await loginAs(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const cust1 = await loginAs(SEED_CUSTOMERS[1]!.email, SEED_PASSWORD_CUSTOMER);

    const { body } = await placeCustomerOrder(cust0.cookies);
    const orderId = body.order!.id;

    // Customer 1 cannot read Customer 0's order
    const readRes = await fetch(`${baseUrl}/api/v1/orders/${orderId}`, {
      headers: { cookie: toCookieHeader(cust1.cookies) },
    });
    expect(readRes.status).toBe(403);

    // Customer 1 cannot cancel Customer 0's order
    const cancelRes = await fetch(`${baseUrl}/api/v1/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(cust1.cookies) },
      body: JSON.stringify({ reason: 'Unauthorized attempt' }),
    });
    expect(cancelRes.status).toBe(403);

    // Customer 0 CAN cancel their own PLACED order
    const ownCancel = await fetch(`${baseUrl}/api/v1/orders/${orderId}/cancel`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(cust0.cookies) },
      body: JSON.stringify({ reason: 'Changed my mind' }),
    });
    expect(ownCancel.status).toBe(200);
    expect(((await ownCancel.json()) as { order: { status: string } }).order.status).toBe('CANCELLED');
  });

  it('7. blocks a disabled driver from logging in or using an existing session and normalizes display names', async () => {
    const admin = await loginAs(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const email = `disabled.driver.${Date.now()}@aerotrack.in`;
    createdUserEmails.push(email);

    // Create a fresh driver with lowercase name to verify automatic capitalisation too
    const createRes = await fetch(`${baseUrl}/api/v1/admin/drivers`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(admin.cookies) },
      body: JSON.stringify({
        fullName: 'chethan kumar',
        email,
        phone: '+91 98450 66778',
        tempPassword: 'TempPass@2026!',
        vehicleType: 'TWO_WHEELER',
        vehicleNumber: `KA-09-ZZ-${String(Date.now()).slice(-4)}`,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { driver: { id: string; fullName: string } };
    expect(created.driver.fullName).toBe('Chethan Kumar');
    expect(formatDisplayName('chethan')).toBe('Chethan');

    // Driver logs in & changes temp password to establish a normal active session
    const firstLogin = await loginAs(email, 'TempPass@2026!');
    expect(firstLogin.status).toBe(200);
    const cpRes = await fetch(`${baseUrl}/api/v1/auth/change-password`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(firstLogin.cookies) },
      body: JSON.stringify({
        currentPassword: 'TempPass@2026!',
        newPassword: 'PersonalPass@2026!',
      }),
    });
    expect(cpRes.status).toBe(200);
    const activeCookies = { ...firstLogin.cookies, ...extractCookies(cpRes) };

    // Confirm active session works before disabling
    expect(
      (
        await fetch(`${baseUrl}/api/v1/driver/orders`, {
          headers: { cookie: toCookieHeader(activeCookies) },
        })
      ).status,
    ).toBe(200);

    // Admin disables driver
    const disableRes = await fetch(`${baseUrl}/api/v1/admin/drivers/${created.driver.id}/status`, {
      method: 'PATCH',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(admin.cookies) },
      body: JSON.stringify({ isActive: false }),
    });
    expect(disableRes.status).toBe(200);

    // Existing access cookie is immediately rejected
    const existingSessionRes = await fetch(`${baseUrl}/api/v1/driver/orders`, {
      headers: { cookie: toCookieHeader(activeCookies) },
    });
    expect(existingSessionRes.status).toBe(401);

    // Existing refresh token is revoked
    const refreshRes = await fetch(`${baseUrl}/api/v1/auth/refresh`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, cookie: toCookieHeader(activeCookies) },
    });
    expect(refreshRes.status).toBe(401);

    // Fresh login is blocked
    const blockedLogin = await loginAs(email, 'PersonalPass@2026!');
    expect(blockedLogin.status).toBe(403);
  });
});
