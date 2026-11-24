import type { NextFunction, Request, Response } from 'express';

interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix?: string;
  message?: string;
}

export function createRateLimiter(options: RateLimitOptions) {
  const hits = new Map<string, number[]>();
  const prefix = options.keyPrefix ?? 'rl';

  return (req: Request, res: Response, next: NextFunction): void => {
    const ip =
      req.ip ||
      req.socket?.remoteAddress ||
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ||
      'unknown';

    const key = `${prefix}:${ip}`;
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const recent = (hits.get(key) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= options.max) {
      res.status(429).json({
        code: 'RATE_LIMITED',
        message: options.message ?? 'Too many attempts. Please wait a minute and try again.',
      });
      return;
    }

    recent.push(now);
    hits.set(key, recent);
    next();
  };
}
