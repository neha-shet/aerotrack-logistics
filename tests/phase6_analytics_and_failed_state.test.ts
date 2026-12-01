import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AdminAnalyticsResponse, Order } from '@aerotrack/shared';
import { createServerApp } from '../server/src/index.ts';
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

describe('Part 3: FAILED Transition Permissions, Admin-Only Analytics & Empty Analytics State', () => {
  let baseUrl = '';
  let closeServer: (() => Promise<void>) | null = null;

  beforeAll(async () => {
    await seedDatabase();
    const { httpServer, io } = createServerApp({ loginRateLimitMax: 100 });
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

  async function login(email: string, password: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email, password }),
    });
    expect(res.status).toBe(200);
    return extractCookieHeader(res);
  }

  it('1. enforces FAILED transition permissions (only assigned driver, only after pickup, requires reason, writes audit + order_events)', async () => {
    const custCookie = await login(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const adminCookie = await login(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const assignedDrvCookie = await login(SEED_DRIVERS[5]!.email, SEED_PASSWORD_DRIVER); // Kavya Hegde -> AT-BLR-1003 (ASSIGNED)
    const otherDrvCookie = await login(SEED_DRIVERS[2]!.email, SEED_PASSWORD_DRIVER); // Meera Nair

    const prePickupOrderId = SEED_ORDERS[2]!.id; // AT-BLR-1003 (ASSIGNED to Kavya)
    const inTransitOrderId = SEED_ORDERS[0]!.id; // AT-BLR-1001 (IN_TRANSIT by Arjun)

    // Customer cannot mark FAILED
    const custFail = await fetch(`${baseUrl}/api/v1/orders/${inTransitOrderId}/transition`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: custCookie },
      body: JSON.stringify({ toStatus: 'FAILED', note: 'Customer trying' }),
    });
    expect(custFail.status).toBe(403);

    // Another driver cannot mark FAILED
    const otherFail = await fetch(`${baseUrl}/api/v1/orders/${prePickupOrderId}/transition`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: otherDrvCookie },
      body: JSON.stringify({ toStatus: 'FAILED', note: 'Wrong driver' }),
    });
    expect(otherFail.status).toBe(403);

    // Assigned driver CANNOT mark FAILED before pickup (ASSIGNED -> FAILED is forbidden)
    const prePickupFail = await fetch(`${baseUrl}/api/v1/orders/${prePickupOrderId}/transition`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: assignedDrvCookie },
      body: JSON.stringify({ toStatus: 'FAILED', note: 'Before pickup' }),
    });
    expect(prePickupFail.status).toBe(422);

    // Advance Kavya's order to PICKED_UP
    for (const st of ['ACCEPTED', 'ARRIVED_AT_PICKUP', 'PICKED_UP']) {
      const r = await fetch(`${baseUrl}/api/v1/orders/${prePickupOrderId}/transition`, {
        method: 'POST',
        headers: { ...CSRF_HEADERS, Cookie: assignedDrvCookie },
        body: JSON.stringify({ toStatus: st }),
      });
      expect(r.status).toBe(200);
    }

    // Missing reason -> 400 VALIDATION_ERROR
    const noReasonFail = await fetch(`${baseUrl}/api/v1/orders/${prePickupOrderId}/transition`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: assignedDrvCookie },
      body: JSON.stringify({ toStatus: 'FAILED', note: '' }),
    });
    expect(noReasonFail.status).toBe(400);

    // Valid FAILED after pickup with reason -> 200
    const reasonText = 'Customer unreachable at Indiranagar gate';
    const okFail = await fetch(`${baseUrl}/api/v1/orders/${prePickupOrderId}/transition`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: assignedDrvCookie },
      body: JSON.stringify({ toStatus: 'FAILED', note: reasonText }),
    });
    expect(okFail.status).toBe(200);
    const failedBody = (await okFail.json()) as { order: Order };
    expect(failedBody.order.status).toBe('FAILED');
    expect(failedBody.order.events?.some((e) => e.toStatus === 'FAILED' && e.note === reasonText)).toBe(true);

    // Admin sees ORDER_FAILED in audit log
    const auditRes = await fetch(`${baseUrl}/api/v1/admin/audit-logs?eventType=ORDER_FAILED`, {
      headers: { Cookie: adminCookie },
    });
    expect(auditRes.status).toBe(200);
    const auditData = (await auditRes.json()) as { logs: Array<{ eventType: string; targetId: string }> };
    expect(auditData.logs.some((l) => l.eventType === 'ORDER_FAILED' && l.targetId === prePickupOrderId)).toBe(true);
  });

  it('2. enforces admin-only RBAC on /api/v1/admin/analytics and returns real 7-day metrics', async () => {
    const unauth = await fetch(`${baseUrl}/api/v1/admin/analytics`);
    expect(unauth.status).toBe(401);

    const custCookie = await login(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const custRes = await fetch(`${baseUrl}/api/v1/admin/analytics`, {
      headers: { Cookie: custCookie },
    });
    expect(custRes.status).toBe(403);

    const drvCookie = await login(SEED_DRIVERS[0]!.email, SEED_PASSWORD_DRIVER);
    const drvRes = await fetch(`${baseUrl}/api/v1/admin/analytics`, {
      headers: { Cookie: drvCookie },
    });
    expect(drvRes.status).toBe(403);

    const adminCookie = await login(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const adminRes = await fetch(`${baseUrl}/api/v1/admin/analytics`, {
      headers: { Cookie: adminCookie },
    });
    expect(adminRes.status).toBe(200);
    const data = (await adminRes.json()) as AdminAnalyticsResponse;
    expect(data.totalOrders).toBeGreaterThanOrEqual(8);
    expect(data.deliveredCount).toBeGreaterThanOrEqual(2);
    expect(data.deliveriesByDay).toHaveLength(7);
    expect(data.topDrivers.length).toBeGreaterThanOrEqual(1);
    expect(data.avgDeliveryMin).toBeGreaterThanOrEqual(1);
  });

  it('3. returns clean empty analytics state when no orders exist', async () => {
    const adminCookie = await login(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const pool = getDbPool();
    await pool.query('TRUNCATE TABLE location_history, order_events, orders RESTART IDENTITY CASCADE');

    const emptyRes = await fetch(`${baseUrl}/api/v1/admin/analytics`, {
      headers: { Cookie: adminCookie },
    });
    expect(emptyRes.status).toBe(200);
    const data = (await emptyRes.json()) as AdminAnalyticsResponse;
    expect(data.totalOrders).toBe(0);
    expect(data.deliveredCount).toBe(0);
    expect(data.avgDeliveryMin).toBeNull();
    expect(data.onTimePercent).toBeNull();
    expect(data.topDrivers).toEqual([]);
    expect(data.deliveriesByDay).toHaveLength(7);
    expect(data.deliveriesByDay.every((d) => d.delivered === 0 && d.failed === 0)).toBe(true);

    // Restore seed data
    await seedDatabase();
  });

  it('4. enforces pre-pickup driver cancellation permissions, reason, order_events and audit_logs', async () => {
    const adminCookie = await login(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const assignedDrvCookie = await login(SEED_DRIVERS[5]!.email, SEED_PASSWORD_DRIVER); // Kavya -> AT-BLR-1003 (ASSIGNED)
    const otherDrvCookie = await login(SEED_DRIVERS[2]!.email, SEED_PASSWORD_DRIVER); // Meera
    const prePickupOrderId = SEED_ORDERS[2]!.id; // AT-BLR-1003 (ASSIGNED to Kavya)
    const postPickupOrderId = SEED_ORDERS[0]!.id; // AT-BLR-1001 (IN_TRANSIT by Arjun)
    const postPickupDrvCookie = await login(SEED_DRIVERS[0]!.email, SEED_PASSWORD_DRIVER);

    // Unassigned driver -> 403
    const otherCancel = await fetch(`${baseUrl}/api/v1/orders/${prePickupOrderId}/cancel`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: otherDrvCookie },
      body: JSON.stringify({ reason: 'Not my job' }),
    });
    expect(otherCancel.status).toBe(403);

    // Missing/short reason -> 400
    const shortReason = await fetch(`${baseUrl}/api/v1/orders/${prePickupOrderId}/cancel`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: assignedDrvCookie },
      body: JSON.stringify({ reason: 'no' }),
    });
    expect(shortReason.status).toBe(400);

    // Assigned driver AFTER pickup cannot cancel (must use FAILED) -> 422
    const postPickupCancel = await fetch(`${baseUrl}/api/v1/orders/${postPickupOrderId}/cancel`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: postPickupDrvCookie },
      body: JSON.stringify({ reason: 'Cannot cancel after pickup' }),
    });
    expect(postPickupCancel.status).toBe(422);

    // Assigned driver BEFORE pickup with valid reason -> 200 CANCELLED
    const cancelReason = 'Pickup shop closed and merchant unreachable';
    const okCancel = await fetch(`${baseUrl}/api/v1/orders/${prePickupOrderId}/cancel`, {
      method: 'POST',
      headers: { ...CSRF_HEADERS, Cookie: assignedDrvCookie },
      body: JSON.stringify({ reason: cancelReason }),
    });
    expect(okCancel.status).toBe(200);
    const cancelledBody = (await okCancel.json()) as { order: Order };
    expect(cancelledBody.order.status).toBe('CANCELLED');
    expect(cancelledBody.order.cancelReason).toBe(cancelReason);
    expect(cancelledBody.order.events?.some((e) => e.toStatus === 'CANCELLED' && e.note === cancelReason)).toBe(true);

    // Admin sees ORDER_CANCELLED in audit log
    const auditRes = await fetch(`${baseUrl}/api/v1/admin/audit-logs?eventType=ORDER_CANCELLED`, {
      headers: { Cookie: adminCookie },
    });
    expect(auditRes.status).toBe(200);
    const auditData = (await auditRes.json()) as { logs: Array<{ eventType: string; targetId: string }> };
    expect(auditData.logs.some((l) => l.eventType === 'ORDER_CANCELLED' && l.targetId === prePickupOrderId)).toBe(true);

    // Restore seed data
    await seedDatabase();
  });
});
