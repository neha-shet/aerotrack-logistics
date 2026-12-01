import { getRedisClient } from '../lib/redis.ts';

export interface LockoutOptions {
  maxAttempts: number;
  lockoutDurationMs: number;
  windowMs: number;
}

const DEFAULT_LOCKOUT_OPTIONS: LockoutOptions = {
  maxAttempts: 5,
  lockoutDurationMs: 5 * 60_000, // 5 minutes temporary lock (never permanent)
  windowMs: 15 * 60_000,
};

interface MemoryCounter {
  count: number;
  expiresAtMs: number;
}

const memoryAttempts = new Map<string, MemoryCounter>();
const memoryLocks = new Map<string, number>();

async function tryConnectedRedis() {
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

async function getLockRemainingSeconds(key: string): Promise<number> {
  const lockKey = `login_lock:${key}`;
  const redis = await tryConnectedRedis();
  if (redis) {
    try {
      const ttlMs = await redis.pttl(lockKey);
      if (ttlMs > 0) return Math.ceil(ttlMs / 1000);
      return 0;
    } catch {
      // Fallback below
    }
  }

  const until = memoryLocks.get(lockKey);
  if (!until) return 0;
  const remainingMs = until - Date.now();
  if (remainingMs <= 0) {
    memoryLocks.delete(lockKey);
    return 0;
  }
  return Math.ceil(remainingMs / 1000);
}

async function incrementFailureKey(key: string, opts: LockoutOptions): Promise<number> {
  const attemptKey = `login_fail:${key}`;
  const lockKey = `login_lock:${key}`;
  const redis = await tryConnectedRedis();

  if (redis) {
    try {
      const count = await redis.incr(attemptKey);
      if (count === 1) {
        await redis.pexpire(attemptKey, opts.windowMs);
      }
      if (count >= opts.maxAttempts) {
        await redis.set(lockKey, '1', 'PX', opts.lockoutDurationMs);
        await redis.del(attemptKey);
        return Math.ceil(opts.lockoutDurationMs / 1000);
      }
      return 0;
    } catch {
      // Fallback below
    }
  }

  const now = Date.now();
  const existing = memoryAttempts.get(attemptKey);
  let nextCount = 1;
  if (existing && existing.expiresAtMs > now) {
    nextCount = existing.count + 1;
    existing.count = nextCount;
  } else {
    memoryAttempts.set(attemptKey, { count: 1, expiresAtMs: now + opts.windowMs });
  }

  if (nextCount >= opts.maxAttempts) {
    memoryLocks.set(lockKey, now + opts.lockoutDurationMs);
    memoryAttempts.delete(attemptKey);
    return Math.ceil(opts.lockoutDurationMs / 1000);
  }
  return 0;
}

async function clearKey(key: string): Promise<void> {
  const attemptKey = `login_fail:${key}`;
  const lockKey = `login_lock:${key}`;
  memoryAttempts.delete(attemptKey);
  memoryLocks.delete(lockKey);

  const redis = await tryConnectedRedis();
  if (redis) {
    try {
      await redis.del(attemptKey, lockKey);
    } catch {
      // Ignore transient Redis error
    }
  }
}

export const LoginProtectionService = {
  async checkLockout(email: string, ip: string): Promise<{ locked: boolean; retryAfterSeconds: number }> {
    const acctKey = `acct:${email.trim().toLowerCase()}`;
    const ipKey = `ip:${ip || 'unknown'}`;

    const [acctRemaining, ipRemaining] = await Promise.all([
      getLockRemainingSeconds(acctKey),
      getLockRemainingSeconds(ipKey),
    ]);
    const retryAfterSeconds = Math.max(acctRemaining, ipRemaining);
    return {
      locked: retryAfterSeconds > 0,
      retryAfterSeconds,
    };
  },

  async recordFailure(
    email: string,
    ip: string,
    overrides?: Partial<LockoutOptions>,
  ): Promise<{ locked: boolean; retryAfterSeconds: number }> {
    const opts: LockoutOptions = { ...DEFAULT_LOCKOUT_OPTIONS, ...overrides };
    const acctKey = `acct:${email.trim().toLowerCase()}`;
    const ipKey = `ip:${ip || 'unknown'}`;

    const [acctLockSec, ipLockSec] = await Promise.all([
      incrementFailureKey(acctKey, opts),
      incrementFailureKey(ipKey, opts),
    ]);
    const retryAfterSeconds = Math.max(acctLockSec, ipLockSec);
    return {
      locked: retryAfterSeconds > 0,
      retryAfterSeconds,
    };
  },

  async clearOnSuccess(email: string, ip: string): Promise<void> {
    const acctKey = `acct:${email.trim().toLowerCase()}`;
    const ipKey = `ip:${ip || 'unknown'}`;
    await Promise.all([clearKey(acctKey), clearKey(ipKey)]);
  },

  async clearLockout(email?: string, ip?: string): Promise<void> {
    const tasks: Promise<void>[] = [];
    if (email && email.trim()) {
      tasks.push(clearKey(`acct:${email.trim().toLowerCase()}`));
    }
    if (ip && ip.trim()) {
      tasks.push(clearKey(`ip:${ip.trim()}`));
    }
    await Promise.all(tasks);
  },
};
