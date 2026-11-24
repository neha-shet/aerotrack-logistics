import type { NextFunction, Request, Response } from 'express';
import { config } from '../config/env.ts';
import { AppError } from './errorHandler.ts';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function getAllowedOrigins(): string[] {
  return config.clientOrigin
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true; // Non-browser clients / same-origin requests without Origin header
  const normalized = origin.trim().replace(/\/+$/, '');
  return getAllowedOrigins().includes(normalized);
}

/**
 * CSRF defense-in-depth for httpOnly SameSite cookie sessions:
 * 1. Requires a non-simple custom header (X-Requested-With: XMLHttpRequest) on all mutating requests,
 *    preventing cross-site form submissions and forcing CORS preflight for cross-origin XHR/fetch.
 * 2. Validates the Origin header against the configured CLIENT_ORIGIN allowlist whenever present.
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    next();
    return;
  }

  const origin = req.headers.origin;
  if (origin && !isAllowedOrigin(origin)) {
    next(
      new AppError(
        403,
        'CSRF_ORIGIN_DENIED',
        'Cross-origin state-changing request blocked by origin policy.',
      ),
    );
    return;
  }

  const xrw = req.headers['x-requested-with'];
  if (xrw !== 'XMLHttpRequest') {
    next(
      new AppError(
        403,
        'CSRF_REQUIRED',
        'Missing required X-Requested-With security header.',
      ),
    );
    return;
  }

  next();
}
