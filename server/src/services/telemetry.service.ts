import type { Server as SocketServer } from 'socket.io';
import {
  ACTIVE_DRIVER_ORDER_STATUSES,
  GEOFENCE_RADIUS_METERS,
  haversineMeters,
  isWithinBengaluru,
  type GeofencePromptEvent,
  type LiveDriverPosition,
  type OrderStatus,
  type UserPublic,
} from '@aerotrack/shared';
import { getDbPool } from '../db/pool.ts';
import { DriverPositionCache, EtaCache } from '../lib/redis.ts';
import { logger } from '../lib/logger.ts';
import { RoutingService } from './routing.service.ts';

const MAX_PLAUSIBLE_SPEED_KMH = 120;
const BATCH_FLUSH_SIZE = 20;
const BATCH_FLUSH_INTERVAL_MS = 5000;
const GEOFENCE_COOLDOWN_MS = 60_000;

interface LocationHistoryBatchItem {
  orderId: string;
  driverId: string;
  lat: number;
  lng: number;
  speedKmh: number;
  headingDeg: number;
  recordedAt: Date;
}

export interface DriverPingInput {
  orderId?: string | null;
  lat: number;
  lng: number;
  speedKmh?: number;
  headingDeg?: number;
}

export interface DriverPingResult {
  ok: boolean;
  code?: string;
  message?: string;
  position?: LiveDriverPosition;
  geofence?: GeofencePromptEvent | null;
}

let historyBatch: LocationHistoryBatchItem[] = [];
let activeFlushPromise: Promise<number> | null = null;
let flushTimer: ReturnType<typeof setInterval> | null = null;
const lastAcceptedPingByDriver = new Map<string, number>();
const geofencePromptedAt = new Map<string, number>();

function computeBearingDeg(fromLat: number, fromLng: number, toLat: number, toLng: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const dLng = toRad(toLng - fromLng);
  const y = Math.sin(dLng) * Math.cos(toRad(toLat));
  const x =
    Math.cos(toRad(fromLat)) * Math.sin(toRad(toLat)) -
    Math.sin(toRad(fromLat)) * Math.cos(toRad(toLat)) * Math.cos(dLng);
  const brng = (toDeg(Math.atan2(y, x)) + 360) % 360;
  return Math.round(brng) % 360;
}

export async function flushLocationHistoryBatch(): Promise<number> {
  if (activeFlushPromise) {
    await activeFlushPromise;
  }
  if (historyBatch.length === 0) return 0;

  const runFlush = async (): Promise<number> => {
    let totalFlushed = 0;
    while (historyBatch.length > 0) {
      const items = historyBatch;
      historyBatch = [];

      const values: string[] = [];
      const params: unknown[] = [];
      items.forEach((item, idx) => {
        const base = idx * 7;
        values.push(
          `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, ST_SetSRID(ST_MakePoint($${base + 4}, $${base + 3}), 4326), $${base + 5}, $${base + 6}, $${base + 7})`,
        );
        params.push(
          item.orderId,
          item.driverId,
          item.lat,
          item.lng,
          item.speedKmh,
          item.headingDeg,
          item.recordedAt,
        );
      });

      try {
        await getDbPool().query(
          `INSERT INTO location_history (order_id, driver_id, lat, lng, location, speed_kmh, heading_deg, recorded_at)
           VALUES ${values.join(', ')}`,
          params,
        );
        totalFlushed += items.length;
      } catch (err) {
        logger.warn({ err, count: items.length }, 'Failed to flush batched location_history');
        break;
      }
    }
    return totalFlushed;
  };

  activeFlushPromise = runFlush();
  try {
    return await activeFlushPromise;
  } finally {
    activeFlushPromise = null;
  }
}

function ensureBatchTimer(): void {
  if (!flushTimer) {
    flushTimer = setInterval(() => {
      void flushLocationHistoryBatch();
    }, BATCH_FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
  }
}

export function stopTelemetryTimers(): void {
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
}

export function resetDriverTelemetryGuards(driverId?: string): void {
  if (driverId) {
    lastAcceptedPingByDriver.delete(driverId);
  } else {
    lastAcceptedPingByDriver.clear();
    geofencePromptedAt.clear();
  }
}

export const TelemetryService = {
  async processDriverPing(
    driver: UserPublic,
    input: DriverPingInput,
    io: SocketServer,
    options: { minPingIntervalMs?: number } = {},
  ): Promise<DriverPingResult> {
    ensureBatchTimer();
    const nowMs = Date.now();
    const minIntervalMs = options.minPingIntervalMs ?? 1200;

    // 1. Validate Bengaluru bounds
    if (!isWithinBengaluru(input.lat, input.lng)) {
      logger.warn({ driverId: driver.id, lat: input.lat, lng: input.lng }, 'Rejected ping outside Bengaluru');
      return {
        ok: false,
        code: 'OUT_OF_SERVICE_AREA',
        message: 'Location coordinates are outside the Bengaluru service area.',
      };
    }

    // 2. Per-driver rate limit
    const prevAcceptedMs = lastAcceptedPingByDriver.get(driver.id);
    if (prevAcceptedMs !== undefined && nowMs - prevAcceptedMs < minIntervalMs) {
      logger.warn({ driverId: driver.id, deltaMs: nowMs - prevAcceptedMs }, 'Rate-limited driver telemetry ping');
      return {
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Location updates are arriving too quickly. Send one ping every 3–5 seconds.',
      };
    }

    // 3. Verify driver holds an active order (ASSIGNED .. IN_TRANSIT) and matches requested orderId
    const pool = getDbPool();
    let orderRow:
      | {
          id: string;
          status: OrderStatus;
          pickup_lat: number;
          pickup_lng: number;
          drop_lat: number;
          drop_lng: number;
        }
      | undefined;

    if (input.orderId) {
      const res = await pool.query<{
        id: string;
        driver_id: string | null;
        status: OrderStatus;
        pickup_lat: number;
        pickup_lng: number;
        drop_lat: number;
        drop_lng: number;
      }>(
        `SELECT id, driver_id, status, pickup_lat, pickup_lng, drop_lat, drop_lng
         FROM orders
         WHERE id = $1
         LIMIT 1`,
        [input.orderId],
      );
      const found = res.rows[0];
      if (!found || found.driver_id !== driver.id) {
        logger.warn({ driverId: driver.id, orderId: input.orderId }, 'Rejected ping for unassigned order');
        return {
          ok: false,
          code: 'FORBIDDEN',
          message: 'You are not assigned to this order.',
        };
      }
      if (!ACTIVE_DRIVER_ORDER_STATUSES.includes(found.status)) {
        logger.info({ driverId: driver.id, orderId: found.id, status: found.status }, 'Ignored ping for non-active order');
        return {
          ok: false,
          code: 'ORDER_NOT_ACTIVE',
          message: 'Location sharing stops once an order is delivered or cancelled.',
        };
      }
      orderRow = found;
    } else {
      const res = await pool.query<{
        id: string;
        status: OrderStatus;
        pickup_lat: number;
        pickup_lng: number;
        drop_lat: number;
        drop_lng: number;
      }>(
        `SELECT id, status, pickup_lat, pickup_lng, drop_lat, drop_lng
         FROM orders
         WHERE driver_id = $1
           AND status = ANY($2::order_status[])
         LIMIT 1`,
        [driver.id, ACTIVE_DRIVER_ORDER_STATUSES],
      );
      orderRow = res.rows[0];
      if (!orderRow) {
        logger.warn({ driverId: driver.id }, 'Rejected telemetry ping from driver with no active order');
        return {
          ok: false,
          code: 'NO_ACTIVE_ORDER',
          message: 'Active delivery assignment required before streaming location telemetry.',
        };
      }
    }

    // 4. Plausible speed validation (<= 120 km/h reported and implied between consecutive pings)
    const reportedSpeed = Number(input.speedKmh ?? 0);
    if (!Number.isFinite(reportedSpeed) || reportedSpeed < 0 || reportedSpeed > MAX_PLAUSIBLE_SPEED_KMH) {
      logger.warn({ driverId: driver.id, speedKmh: reportedSpeed }, 'Rejected ping with impossible reported speed');
      return {
        ok: false,
        code: 'IMPLAUSIBLE_SPEED',
        message: 'Reported vehicle speed exceeds plausible Bengaluru road limits.',
      };
    }

    const prevPos = await DriverPositionCache.get(driver.id);
    let computedHeading = Number.isFinite(input.headingDeg)
      ? Math.round(Number(input.headingDeg)) % 360
      : prevPos?.headingDeg ?? 0;
    let effectiveSpeed = reportedSpeed;

    if (prevPos && prevPos.orderId === orderRow.id) {
      const distMeters = haversineMeters(
        { lat: prevPos.lat, lng: prevPos.lng },
        { lat: input.lat, lng: input.lng },
      );
      const prevTimeMs = new Date(prevPos.timestamp).getTime();
      const dtSeconds = Math.max(0.5, (nowMs - prevTimeMs) / 1000);
      const impliedKmh = (distMeters / dtSeconds) * 3.6;

      if (distMeters > 250 && impliedKmh > MAX_PLAUSIBLE_SPEED_KMH) {
        logger.warn(
          { driverId: driver.id, distMeters: Math.round(distMeters), dtSeconds, impliedKmh: Math.round(impliedKmh) },
          'Rejected teleporting driver ping (> 120 km/h jump)',
        );
        return {
          ok: false,
          code: 'IMPLAUSIBLE_SPEED',
          message: 'Location jump implies an impossible speed (> 120 km/h) and was ignored.',
        };
      }

      if (distMeters > 5 && (input.headingDeg === undefined || input.headingDeg === 0)) {
        computedHeading = computeBearingDeg(prevPos.lat, prevPos.lng, input.lat, input.lng);
      }
      if (effectiveSpeed === 0 && distMeters > 5 && dtSeconds <= 30) {
        effectiveSpeed = Math.min(MAX_PLAUSIBLE_SPEED_KMH, Math.round(impliedKmh * 10) / 10);
      }
    }

    lastAcceptedPingByDriver.set(driver.id, nowMs);

    // 5. Recompute live ETA (cached every ~15s via Redis + OSRM)
    const headingToPickup =
      orderRow.status === 'ASSIGNED' ||
      orderRow.status === 'ACCEPTED' ||
      orderRow.status === 'ARRIVED_AT_PICKUP';
    const targetLat = headingToPickup ? Number(orderRow.pickup_lat) : Number(orderRow.drop_lat);
    const targetLng = headingToPickup ? Number(orderRow.pickup_lng) : Number(orderRow.drop_lng);
    const etaCacheKey = `${orderRow.id}:${headingToPickup ? 'pickup' : 'drop'}`;

    let etaEntry = await EtaCache.get(etaCacheKey);
    const movedSinceEtaMeters = etaEntry
      ? haversineMeters(
          { lat: etaEntry.fromLat, lng: etaEntry.fromLng },
          { lat: input.lat, lng: input.lng },
        )
      : Number.POSITIVE_INFINITY;

    if (!etaEntry || movedSinceEtaMeters > 150) {
      const leg = await RoutingService.estimateRemainingLeg({
        fromLat: input.lat,
        fromLng: input.lng,
        toLat: targetLat,
        toLng: targetLng,
      });
      if (leg) {
        etaEntry = {
          remainingKm: leg.remainingKm,
          etaMin: Math.max(1, leg.etaMin),
          estimatedArrivalIso: leg.estimatedArrivalIso,
          computedAtMs: nowMs,
          fromLat: input.lat,
          fromLng: input.lng,
        };
        await EtaCache.set(etaCacheKey, etaEntry);
      } else {
        etaEntry = null;
      }
    }

    // 6. PostGIS ST_DWithin 100m geofence prompt (NEVER auto-changes order status!)
    let geofenceEvent: GeofencePromptEvent | null = null;
    if (orderRow.status === 'ACCEPTED' || orderRow.status === 'IN_TRANSIT') {
      const checkPickup = orderRow.status === 'ACCEPTED';
      const geomColumn = checkPickup ? 'pickup_geom' : 'drop_geom';
      const gfRes = await pool.query<{ within: boolean; dist_m: string | number }>(
        `SELECT ST_DWithin(
                  ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography,
                  ${geomColumn}::geography,
                  $4
                ) AS within,
                ST_Distance(
                  ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography,
                  ${geomColumn}::geography
                ) AS dist_m
         FROM orders
         WHERE id = $3`,
        [input.lat, input.lng, orderRow.id, GEOFENCE_RADIUS_METERS],
      );
      const gf = gfRes.rows[0];
      if (gf?.within) {
        const target = checkPickup ? 'PICKUP' : 'DROP';
        const dedupeKey = `${orderRow.id}:${target}`;
        const lastPrompt = geofencePromptedAt.get(dedupeKey) ?? 0;
        if (nowMs - lastPrompt > GEOFENCE_COOLDOWN_MS) {
          geofencePromptedAt.set(dedupeKey, nowMs);
          geofenceEvent = {
            orderId: orderRow.id,
            driverId: driver.id,
            target,
            distanceMeters: Math.round(Number(gf.dist_m)),
            message: checkPickup
              ? "You've arrived at the pickup. Confirm?"
              : "You've arrived at the drop-off. Ready to enter OTP?",
            suggestedStatus: checkPickup ? 'ARRIVED_AT_PICKUP' : 'DELIVERED',
            timestamp: new Date(nowMs).toISOString(),
          };
          io.to(`driver:${driver.id}`).emit('order:geofence', geofenceEvent);
        }
      }
    }

    // 7. Persist: Redis latest position (TTL) + driver_locations update + batched location_history
    const livePos: LiveDriverPosition = {
      driverId: driver.id,
      orderId: orderRow.id,
      lat: Number(input.lat.toFixed(6)),
      lng: Number(input.lng.toFixed(6)),
      speedKmh: Math.round(effectiveSpeed * 10) / 10,
      headingDeg: computedHeading,
      timestamp: new Date(nowMs).toISOString(),
      isStale: false,
      etaMin: etaEntry ? Math.max(1, etaEntry.etaMin) : null,
      remainingKm: etaEntry ? etaEntry.remainingKm : null,
      estimatedArrivalIso: etaEntry ? etaEntry.estimatedArrivalIso : null,
    };

    await Promise.all([
      DriverPositionCache.set(driver.id, livePos),
      pool.query(
        `UPDATE driver_locations
         SET lat = $2,
             lng = $3,
             location = ST_SetSRID(ST_MakePoint($3, $2), 4326),
             speed_kmh = $4,
             heading_deg = $5,
             last_ping_at = NOW(),
             updated_at = NOW()
         WHERE driver_id = $1`,
        [driver.id, livePos.lat, livePos.lng, livePos.speedKmh, livePos.headingDeg],
      ),
    ]);

    historyBatch.push({
      orderId: orderRow.id,
      driverId: driver.id,
      lat: livePos.lat,
      lng: livePos.lng,
      speedKmh: livePos.speedKmh,
      headingDeg: livePos.headingDeg,
      recordedAt: new Date(nowMs),
    });
    if (historyBatch.length >= BATCH_FLUSH_SIZE) {
      void flushLocationHistoryBatch();
    }

    // 8. Scoped real-time broadcasts (ONLY admin:all and this active order's room)
    io.to('admin:all').emit('driver:location:update', livePos);
    io.to(`order:${orderRow.id}`).emit('driver:location:update', livePos);

    return {
      ok: true,
      position: livePos,
      geofence: geofenceEvent,
    };
  },
};
