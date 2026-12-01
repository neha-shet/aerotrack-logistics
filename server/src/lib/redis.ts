import Redis from 'ioredis';
import type { LiveDriverPosition } from '@aerotrack/shared';
import { config } from '../config/env.ts';

let redisClient: Redis | null = null;

export function getRedisClient(): Redis {
  if (!redisClient) {
    redisClient = new Redis(config.redisUrl, {
      keyPrefix: process.env.REDIS_KEY_PREFIX || undefined,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2000,
      enableOfflineQueue: false,
      retryStrategy(times) {
        if (times > 3) return null;
        return Math.min(times * 250, 1000);
      },
    });
    redisClient.on('error', () => {
      // Errors are handled per-operation so transient Redis blips do not crash the process
    });
  }
  return redisClient;
}

async function ensureConnected(): Promise<Redis | null> {
  const client = getRedisClient();
  if (client.status === 'ready') return client;
  if (client.status === 'wait' || client.status === 'end' || client.status === 'close') {
    try {
      await client.connect();
      return client;
    } catch {
      return null;
    }
  }
  return null;
}

export async function checkRedisHealth(): Promise<{ ok: boolean; error?: string }> {
  try {
    const client = await ensureConnected();
    if (!client) {
      return { ok: false, error: 'Unable to connect to Redis' };
    }
    const pong = await client.ping();
    return { ok: pong === 'PONG' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function closeRedisClient(): Promise<void> {
  if (redisClient) {
    const c = redisClient;
    redisClient = null;
    try {
      await c.quit();
    } catch {
      c.disconnect();
    }
  }
}

/**
 * Ephemeral customer-only OTP display cache (24h TTL, cleared immediately on terminal state).
 * PostgreSQL persists ONLY the bcrypt hash (`delivery_otp_hash`) and NEVER plaintext OTPs.
 */
const otpMemoryFallback = new Map<string, { otp: string; expiresAt: number }>();
const OTP_TTL_SECONDS = 24 * 60 * 60;

export const OtpDisplayCache = {
  async set(orderId: string, otp: string): Promise<void> {
    const key = `aerotrack:order_otp:${orderId}`;
    otpMemoryFallback.set(orderId, { otp, expiresAt: Date.now() + OTP_TTL_SECONDS * 1000 });
    try {
      const client = await ensureConnected();
      if (client) {
        await client.set(key, otp, 'EX', OTP_TTL_SECONDS);
      }
    } catch {
      // Fallback map already populated
    }
  },

  async get(orderId: string): Promise<string | null> {
    const key = `aerotrack:order_otp:${orderId}`;
    try {
      const client = await ensureConnected();
      if (client) {
        const val = await client.get(key);
        if (val) return val;
      }
    } catch {
      // Fall through to in-memory cache
    }
    const mem = otpMemoryFallback.get(orderId);
    if (!mem) return null;
    if (Date.now() > mem.expiresAt) {
      otpMemoryFallback.delete(orderId);
      return null;
    }
    return mem.otp;
  },

  async del(orderId: string): Promise<void> {
    otpMemoryFallback.delete(orderId);
    const key = `aerotrack:order_otp:${orderId}`;
    try {
      const client = await ensureConnected();
      if (client) {
        await client.del(key);
      }
    } catch {
      // Ignore cleanup error
    }
  },
};

/**
 * Short-TTL cache for Bengaluru geocoding lookups to respect external provider policies.
 */
const geocodeMemoryCache = new Map<string, { value: string; expiresAt: number }>();
const GEOCODE_TTL_SECONDS = 15 * 60;

export const GeocodeCache = {
  async get<T>(cacheKey: string): Promise<T | null> {
    const redisKey = `aerotrack:geocode:${cacheKey}`;
    try {
      const client = await ensureConnected();
      if (client) {
        const raw = await client.get(redisKey);
        if (raw) return JSON.parse(raw) as T;
      }
    } catch {
      // Fall through to memory cache
    }
    const entry = geocodeMemoryCache.get(cacheKey);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      geocodeMemoryCache.delete(cacheKey);
      return null;
    }
    return JSON.parse(entry.value) as T;
  },

  async set(cacheKey: string, value: unknown): Promise<void> {
    const serialized = JSON.stringify(value);
    if (geocodeMemoryCache.size > 400) {
      const firstKey = geocodeMemoryCache.keys().next().value;
      if (firstKey) geocodeMemoryCache.delete(firstKey);
    }
    geocodeMemoryCache.set(cacheKey, {
      value: serialized,
      expiresAt: Date.now() + GEOCODE_TTL_SECONDS * 1000,
    });

    const redisKey = `aerotrack:geocode:${cacheKey}`;
    try {
      const client = await ensureConnected();
      if (client) {
        await client.set(redisKey, serialized, 'EX', GEOCODE_TTL_SECONDS);
      }
    } catch {
      // Ignore Redis write error; memory cache already holds result
    }
  },
};

/**
 * Latest live driver position stored in Redis with TTL (10 minutes) + memory mirror.
 * Enables immediate marker rendering on page refresh or socket reconnect without waiting for the next ping.
 */
const driverPosMemory = new Map<string, { value: LiveDriverPosition; expiresAt: number }>();
const DRIVER_POS_TTL_SECONDS = 10 * 60;

export const DriverPositionCache = {
  async set(driverId: string, position: LiveDriverPosition): Promise<void> {
    const key = `aerotrack:driver_pos:${driverId}`;
    driverPosMemory.set(driverId, {
      value: position,
      expiresAt: Date.now() + DRIVER_POS_TTL_SECONDS * 1000,
    });
    try {
      const client = await ensureConnected();
      if (client) {
        await client.set(key, JSON.stringify(position), 'EX', DRIVER_POS_TTL_SECONDS);
      }
    } catch {
      // Fallback memory mirror already updated
    }
  },

  async get(driverId: string): Promise<LiveDriverPosition | null> {
    const key = `aerotrack:driver_pos:${driverId}`;
    try {
      const client = await ensureConnected();
      if (client) {
        const raw = await client.get(key);
        if (raw) return JSON.parse(raw) as LiveDriverPosition;
      }
    } catch {
      // Fall through to memory mirror
    }
    const mem = driverPosMemory.get(driverId);
    if (!mem) return null;
    if (Date.now() > mem.expiresAt) {
      driverPosMemory.delete(driverId);
      return null;
    }
    return mem.value;
  },

  async del(driverId: string): Promise<void> {
    driverPosMemory.delete(driverId);
    try {
      const client = await ensureConnected();
      if (client) {
        await client.del(`aerotrack:driver_pos:${driverId}`);
      }
    } catch {
      // Ignore cleanup errors
    }
  },
};

/**
 * 15-second TTL cache for OSRM live ETA recomputations per order+target.
 */
export interface CachedEtaEntry {
  remainingKm: number;
  etaMin: number;
  estimatedArrivalIso: string;
  computedAtMs: number;
  fromLat: number;
  fromLng: number;
}

const etaMemoryCache = new Map<string, { value: CachedEtaEntry; expiresAt: number }>();
const ETA_TTL_SECONDS = 15;

export const EtaCache = {
  async get(cacheKey: string): Promise<CachedEtaEntry | null> {
    const redisKey = `aerotrack:eta:${cacheKey}`;
    try {
      const client = await ensureConnected();
      if (client) {
        const raw = await client.get(redisKey);
        if (raw) return JSON.parse(raw) as CachedEtaEntry;
      }
    } catch {
      // Fall through to memory
    }
    const entry = etaMemoryCache.get(cacheKey);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      etaMemoryCache.delete(cacheKey);
      return null;
    }
    return entry.value;
  },

  async set(cacheKey: string, value: CachedEtaEntry): Promise<void> {
    etaMemoryCache.set(cacheKey, {
      value,
      expiresAt: Date.now() + ETA_TTL_SECONDS * 1000,
    });
    const redisKey = `aerotrack:eta:${cacheKey}`;
    try {
      const client = await ensureConnected();
      if (client) {
        await client.set(redisKey, JSON.stringify(value), 'EX', ETA_TTL_SECONDS);
      }
    } catch {
      // Ignore Redis write error
    }
  },
};
