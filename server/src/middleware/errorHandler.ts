import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { InvalidOrderTransitionError } from '@aerotrack/shared';
import { logger } from '../lib/logger.ts';

export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      code: err.code,
      message: err.message,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      code: 'VALIDATION_ERROR',
      message: err.issues[0]?.message ?? 'Invalid request input.',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }

  if (err instanceof InvalidOrderTransitionError) {
    res.status(err.statusCode).json({
      code: err.code,
      message: err.message,
    });
    return;
  }

  // PostgreSQL unique/constraint errors
  if (typeof err === 'object' && err !== null && 'code' in err) {
    const pgCode = (err as { code?: string; detail?: string }).code;
    if (pgCode === '23505') {
      res.status(409).json({
        code: 'CONFLICT',
        message: 'A record with this unique value already exists.',
      });
      return;
    }
    if (pgCode === '22P02') {
      res.status(400).json({
        code: 'INVALID_IDENTIFIER',
        message: 'Malformed identifier format.',
      });
      return;
    }
  }

  logger.error({ err }, 'Unhandled server error');
  res.status(500).json({
    code: 'INTERNAL_SERVER_ERROR',
    message: 'An unexpected error occurred. Please try again.',
  });
}
