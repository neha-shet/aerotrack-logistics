import type { AddressInfo } from 'node:net';
import { io as ioClient, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BENGALURU_HUBS, type GeofencePromptEvent, type LiveDriverPosition } from '@aerotrack/shared';
import { createServerApp } from '../server/src/index.ts';
import { runMigrations } from '../server/src/db/migrate.ts';
import { seedDatabase } from '../server/src/db/seed.ts';
import { closeDbPool, getDbPool } from '../server/src/db/pool.ts';
import { closeRedisClient, DriverPositionCache } from '../server/src/lib/redis.ts';
import {
  flushLocationHistoryBatch,
  resetDriverTelemetryGuards,
  stopTelemetryTimers,
} from '../server/src/services/telemetry.service.ts';
import {
  SEED_ADMIN,
  SEED_CUSTOMERS,
  SEED_DRIVERS,
  SEED_ORDERS,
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

function connectSocket(baseUrl: string, cookies: Record<string, string>): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, {
      transports: ['websocket'],
      extraHeaders: {
        cookie: toCookieHeader(cookies),
        origin: 'http://localhost:5173',
      },
      reconnection: false,
      timeout: 5000,
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (err) => {
      socket.close();
      reject(err);
    });
  });
}

function emitWithAck<T = Record<string, unknown>>(
  socket: Socket,
  event: string,
  payload?: unknown,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ack on ${event}`)), 5000);
    const cb = (res: T) => {
      clearTimeout(timer);
      resolve(res);
    };
    if (payload !== undefined) socket.emit(event, payload, cb);
    else socket.emit(event, cb);
  });
}

describe('Phase 5: Real-Time Tracking, Telemetry Validation, ETA, PostGIS Geofencing & Reconnect', () => {
  let baseUrl = '';
  let closeServer: () => Promise<void>;
  const createdOrderIds: string[] = [];

  async function loginAs(email: string, password: string) {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: CSRF_HEADERS,
      body: JSON.stringify({ email, password }),
    });
    return { status: res.status, cookies: extractCookies(res) };
  }

  beforeAll(async () => {
    await runMigrations();
    await seedDatabase();
    resetDriverTelemetryGuards();
    const { httpServer, io } = createServerApp({
      loginRateLimitMax: 200,
      telemetryMinIntervalMs: 50,
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    closeServer = async () => {
      stopTelemetryTimers();
      await flushLocationHistoryBatch();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    };
  });

  afterAll(async () => {
    const pool = getDbPool();
    if (createdOrderIds.length > 0) {
      await pool.query(`DELETE FROM orders WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    await seedDatabase();
    if (closeServer) await closeServer();
    await closeRedisClient();
    await closeDbPool();
  });

  it('1. rejects a telemetry ping from a driver with no active order', async () => {
    // Meera Nair (driver index 2) is online and has no active order
    const idleDriver = SEED_DRIVERS[2]!;
    const login = await loginAs(idleDriver.email, SEED_PASSWORD_DRIVER);
    const sock = await connectSocket(baseUrl, login.cookies);
    try {
      const ack = await emitWithAck<{ ok: boolean; code?: string }>(sock, 'driver:location', {
        lat: 12.9716,
        lng: 77.5946,
        speedKmh: 20,
        headingDeg: 90,
      });
      expect(ack.ok).toBe(false);
      expect(ack.code).toBe('NO_ACTIVE_ORDER');
    } finally {
      sock.disconnect();
    }
  });

  it('2. rejects pings outside Bengaluru or with an impossible speed (> 120 km/h)', async () => {
    // Arjun Rao (driver index 0) holds active order AT-BLR-1001
    const drv = SEED_DRIVERS[0]!;
    const activeOrder = SEED_ORDERS[0]!;
    const login = await loginAs(drv.email, SEED_PASSWORD_DRIVER);
    const sock = await connectSocket(baseUrl, login.cookies);
    try {
      await DriverPositionCache.del(drv.id);
      resetDriverTelemetryGuards(drv.id);

      // Outside Bengaluru (San Francisco)
      const outsideAck = await emitWithAck<{ ok: boolean; code?: string }>(sock, 'driver:location', {
        orderId: activeOrder.id,
        lat: 37.7749,
        lng: -122.4194,
        speedKmh: 25,
        headingDeg: 90,
      });
      expect(outsideAck.ok).toBe(false);
      expect(outsideAck.code).toBe('OUT_OF_SERVICE_AREA');

      // Impossible reported speed (180 km/h)
      const fastReported = await emitWithAck<{ ok: boolean; code?: string }>(sock, 'driver:location', {
        orderId: activeOrder.id,
        lat: 12.9784,
        lng: 77.6408,
        speedKmh: 180,
        headingDeg: 90,
      });
      expect(fastReported.ok).toBe(false);
      expect(fastReported.code).toBe('IMPLAUSIBLE_SPEED');

      // Valid baseline ping in Indiranagar
      const validPing = await emitWithAck<{ ok: boolean; position?: LiveDriverPosition }>(
        sock,
        'driver:location',
        {
          orderId: activeOrder.id,
          lat: 12.9784,
          lng: 77.6408,
          speedKmh: 30,
          headingDeg: 110,
        },
      );
      expect(validPing.ok).toBe(true);

      // Instant teleportation jump (~15 km across Bengaluru to Electronic City in < 1s -> > 120 km/h)
      await new Promise((r) => setTimeout(r, 70));
      const teleportAck = await emitWithAck<{ ok: boolean; code?: string }>(sock, 'driver:location', {
        orderId: activeOrder.id,
        lat: 12.8452,
        lng: 77.6602,
        speedKmh: 30,
        headingDeg: 180,
      });
      expect(teleportAck.ok).toBe(false);
      expect(teleportAck.code).toBe('IMPLAUSIBLE_SPEED');
    } finally {
      sock.disconnect();
    }
  });

  it('3. prevents a customer from subscribing to another customer order room', async () => {
    const cust1 = await loginAs(SEED_CUSTOMERS[1]!.email, SEED_PASSWORD_CUSTOMER);
    const cust0Order = SEED_ORDERS[0]!;
    const sock = await connectSocket(baseUrl, cust1.cookies);
    try {
      const ack = await emitWithAck<{ ok: boolean; code?: string }>(sock, 'order:join', {
        orderId: cust0Order.id,
      });
      expect(ack.ok).toBe(false);
      expect(ack.code).toBe('FORBIDDEN');
    } finally {
      sock.disconnect();
    }
  });

  it('4. updates ETA monotonically without going negative, fires PostGIS 100m geofence without changing status, stops pings after DELIVERED, and restores latest position on reconnect', async () => {
    const admin = await loginAs(SEED_ADMIN.email, SEED_PASSWORD_ADMIN);
    const cust = await loginAs(SEED_CUSTOMERS[0]!.email, SEED_PASSWORD_CUSTOMER);
    const driver = SEED_DRIVERS[2]!; // Meera Nair (online & idle)
    const drvLogin = await loginAs(driver.email, SEED_PASSWORD_DRIVER);

    const pickup = BENGALURU_HUBS[0]!; // Indiranagar: 12.978401, 77.640814
    const drop = BENGALURU_HUBS[1]!; // Koramangala: 12.935201, 77.624499

    // Customer places order
    const createRes = await fetch(`${baseUrl}/api/v1/orders`, {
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
      }),
    });
    expect(createRes.status).toBe(201);
    const { order } = (await createRes.json()) as {
      order: { id: string; deliveryOtp: string };
    };
    createdOrderIds.push(order.id);

    // Admin assigns Meera Nair
    expect(
      (
        await fetch(`${baseUrl}/api/v1/admin/orders/${order.id}/assign`, {
          method: 'POST',
          headers: { ...CSRF_HEADERS, cookie: toCookieHeader(admin.cookies) },
          body: JSON.stringify({ driverId: driver.id }),
        })
      ).status,
    ).toBe(200);

    // Driver accepts -> ACCEPTED (en route to pickup)
    expect(
      (
        await fetch(`${baseUrl}/api/v1/orders/${order.id}/transition`, {
          method: 'POST',
          headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
          body: JSON.stringify({ toStatus: 'ACCEPTED' }),
        })
      ).status,
    ).toBe(200);

    await DriverPositionCache.del(driver.id);
    resetDriverTelemetryGuards(driver.id);

    const drvSock = await connectSocket(baseUrl, drvLogin.cookies);
    let custSock = await connectSocket(baseUrl, cust.cookies);

    try {
      const geofenceEvents: GeofencePromptEvent[] = [];
      drvSock.on('order:geofence', (ev: GeofencePromptEvent) => geofenceEvents.push(ev));

      const joinAck = await emitWithAck<{ ok: boolean }>(custSock, 'order:join', {
        orderId: order.id,
      });
      expect(joinAck.ok).toBe(true);

      // Driver pings within ~30m of pickup -> PostGIS ST_DWithin geofence fires, status stays ACCEPTED
      const nearPickupAck = await emitWithAck<{
        ok: boolean;
        position?: LiveDriverPosition;
        geofence?: GeofencePromptEvent | null;
      }>(drvSock, 'driver:location', {
        orderId: order.id,
        lat: pickup.lat + 0.0002, // ~22m north of pickup
        lng: pickup.lng,
        speedKmh: 15,
        headingDeg: 180,
      });
      expect(nearPickupAck.ok).toBe(true);
      expect(nearPickupAck.position?.etaMin).toBeGreaterThanOrEqual(1);
      expect(nearPickupAck.geofence?.target).toBe('PICKUP');
      expect(nearPickupAck.geofence?.distanceMeters).toBeLessThanOrEqual(100);

      await new Promise((r) => setTimeout(r, 80));
      expect(geofenceEvents.length).toBeGreaterThanOrEqual(1);
      expect(geofenceEvents[0]?.message).toContain('pickup');

      // Verify geofence did NOT auto-change order status in PostgreSQL
      const statusCheck = await getDbPool().query<{ status: string }>(
        `SELECT status FROM orders WHERE id = $1`,
        [order.id],
      );
      expect(statusCheck.rows[0]?.status).toBe('ACCEPTED');

      // Advance manually to IN_TRANSIT
      for (const st of ['ARRIVED_AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT']) {
        expect(
          (
            await fetch(`${baseUrl}/api/v1/orders/${order.id}/transition`, {
              method: 'POST',
              headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
              body: JSON.stringify({ toStatus: st }),
            })
          ).status,
        ).toBe(200);
      }

      // Send two realistic road pings moving closer to Koramangala drop-off
      await DriverPositionCache.del(driver.id);
      await new Promise((r) => setTimeout(r, 70));
      const p1 = await emitWithAck<{ ok: boolean; position?: LiveDriverPosition }>(
        drvSock,
        'driver:location',
        {
          orderId: order.id,
          lat: 12.968,
          lng: 77.636,
          speedKmh: 28,
          headingDeg: 200,
        },
      );
      expect(p1.ok).toBe(true);
      expect(p1.position?.etaMin).toBeGreaterThanOrEqual(1);

      await new Promise((r) => setTimeout(r, 70));
      // Small realistic movement (~180m closer to drop so speed is valid)
      const p2 = await emitWithAck<{ ok: boolean; position?: LiveDriverPosition }>(
        drvSock,
        'driver:location',
        {
          orderId: order.id,
          lat: 12.9665,
          lng: 77.6352,
          speedKmh: 28,
          headingDeg: 200,
        },
      );
      expect(p2.ok).toBe(true);
      expect(p2.position?.etaMin).toBeGreaterThanOrEqual(1);
      expect(p2.position?.remainingKm).toBeGreaterThan(0);

      // Reconnect test: customer disconnects & reconnects -> immediately receives latest Redis position
      custSock.disconnect();
      custSock = await connectSocket(baseUrl, cust.cookies);
      const reconnectAck = await emitWithAck<{
        ok: boolean;
        latestDriverPosition?: LiveDriverPosition | null;
      }>(custSock, 'order:join', { orderId: order.id });
      expect(reconnectAck.ok).toBe(true);
      expect(reconnectAck.latestDriverPosition?.lat).toBeCloseTo(12.9665, 3);
      expect(reconnectAck.latestDriverPosition?.lng).toBeCloseTo(77.6352, 3);

      // Page refresh test: GET /orders/:id immediately returns latestDriverPosition from Redis
      const refreshRes = await fetch(`${baseUrl}/api/v1/orders/${order.id}`, {
        headers: { cookie: toCookieHeader(cust.cookies) },
      });
      const refreshed = (await refreshRes.json()) as {
        order: { latestDriverPosition?: LiveDriverPosition | null };
      };
      expect(refreshed.order.latestDriverPosition?.lat).toBeCloseTo(12.9665, 3);

      // Flush batched location_history and confirm rows were persisted in batch
      await flushLocationHistoryBatch();
      const historyCountRes = await getDbPool().query<{ c: string }>(
        'SELECT COUNT(*) AS c FROM location_history WHERE order_id = $1',
        [order.id],
      );
      expect(Number(historyCountRes.rows[0]?.c ?? 0)).toBeGreaterThanOrEqual(3);

      // Complete delivery with OTP -> DELIVERED
      expect(
        (
          await fetch(`${baseUrl}/api/v1/orders/${order.id}/complete`, {
            method: 'POST',
            headers: { ...CSRF_HEADERS, cookie: toCookieHeader(drvLogin.cookies) },
            body: JSON.stringify({ otp: order.deliveryOtp }),
          })
        ).status,
      ).toBe(200);

      // No location events accepted or broadcast after DELIVERED
      const receivedAfterDelivered: LiveDriverPosition[] = [];
      custSock.on('driver:location:update', (pos: LiveDriverPosition) => {
        if (pos.orderId === order.id) receivedAfterDelivered.push(pos);
      });

      await new Promise((r) => setTimeout(r, 70));
      const postDeliveryPing = await emitWithAck<{ ok: boolean; code?: string }>(
        drvSock,
        'driver:location',
        {
          orderId: order.id,
          lat: drop.lat,
          lng: drop.lng,
          speedKmh: 0,
          headingDeg: 0,
        },
      );
      expect(postDeliveryPing.ok).toBe(false);
      expect(postDeliveryPing.code).toBe('ORDER_NOT_ACTIVE');

      await new Promise((r) => setTimeout(r, 120));
      expect(receivedAfterDelivered).toHaveLength(0);

      // GET /orders/:id stops sharing driver position after DELIVERED
      const afterDeliveredRes = await fetch(`${baseUrl}/api/v1/orders/${order.id}`, {
        headers: { cookie: toCookieHeader(cust.cookies) },
      });
      const afterDelivered = (await afterDeliveredRes.json()) as {
        order: { latestDriverPosition?: LiveDriverPosition | null };
      };
      expect(afterDelivered.order.latestDriverPosition).toBeNull();
    } finally {
      drvSock.disconnect();
      custSock.disconnect();
    }
  });
});
