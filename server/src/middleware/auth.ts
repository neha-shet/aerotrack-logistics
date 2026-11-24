import type { NextFunction, Request, Response } from 'express';
import type { Role, UserPublic } from '@aerotrack/shared';
import { ACCESS_COOKIE_NAME, verifyAccessToken } from '../services/auth.service.ts';
import { mapUserRowToPublic, UserRepo } from '../repositories/user.repo.ts';
import { AppError } from './errorHandler.ts';

declare global {
  namespace Express {
    interface Request {
      user?: UserPublic;
    }
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = req.cookies?.[ACCESS_COOKIE_NAME] as string | undefined;
    if (!token) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required. Please sign in.'));
      return;
    }

    const payload = verifyAccessToken(token);
    if (!payload) {
      next(new AppError(401, 'TOKEN_EXPIRED', 'Your session has expired. Please sign in again.'));
      return;
    }

    const row = await UserRepo.findById(payload.sub);
    if (!row || !row.is_active) {
      next(new AppError(401, 'ACCOUNT_INACTIVE', 'Account is inactive or no longer exists.'));
      return;
    }

    req.user = mapUserRowToPublic(row);
    next();
  } catch (err) {
    next(err);
  }
}

export function requirePasswordChanged(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
    return;
  }
  if (req.user.mustChangePassword) {
    next(
      new AppError(
        403,
        'PASSWORD_CHANGE_REQUIRED',
        'You must change your temporary password before continuing.',
      ),
    );
    return;
  }
  next();
}

export function requireRole(...allowedRoles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          'You do not have permission to access this resource.',
        ),
      );
      return;
    }
    next();
  };
}
