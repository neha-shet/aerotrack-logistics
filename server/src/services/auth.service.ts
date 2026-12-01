import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Response } from 'express';
import {
  formatDisplayName,
  normalizeEmail,
  normalizeIndianPhone,
  validatePasswordRules,
  type Role,
  type UserPublic,
  type VehicleType,
} from '@aerotrack/shared';
import { config } from '../config/env.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { mapUserRowToPublic, UserRepo } from '../repositories/user.repo.ts';
import { TokenRepo } from '../repositories/token.repo.ts';
import { AuditService } from './audit.service.ts';

export const ACCESS_COOKIE_NAME = 'at_access';
export const REFRESH_COOKIE_NAME = 'at_refresh';

const ACCESS_MAX_AGE_MS = 15 * 60 * 1000; // 15 minutes
const REFRESH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const BCRYPT_ROUNDS = 10;

export interface AccessTokenPayload {
  sub: string;
  role: Role;
  email: string;
  fullName: string;
  mustChangePassword: boolean;
}

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function signAccessToken(user: UserPublic): string {
  const payload: AccessTokenPayload = {
    sub: user.id,
    role: user.role,
    email: user.email,
    fullName: user.fullName,
    mustChangePassword: user.mustChangePassword,
  };
  return jwt.sign(payload, config.jwtAccessSecret, {
    expiresIn: config.jwtAccessTtl as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload | null {
  try {
    const decoded = jwt.verify(token, config.jwtAccessSecret);
    if (typeof decoded !== 'object' || decoded === null || !decoded.sub) {
      return null;
    }
    return decoded as AccessTokenPayload;
  } catch {
    return null;
  }
}

export function setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
  const baseOptions = {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax' as const,
    path: '/',
  };
  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    ...baseOptions,
    maxAge: ACCESS_MAX_AGE_MS,
  });
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...baseOptions,
    maxAge: REFRESH_MAX_AGE_MS,
  });
}

export function clearAuthCookies(res: Response): void {
  const baseOptions = {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax' as const,
    path: '/',
  };
  res.clearCookie(ACCESS_COOKIE_NAME, baseOptions);
  res.clearCookie(REFRESH_COOKIE_NAME, baseOptions);
}

async function issueSession(user: UserPublic, existingFamilyId?: string): Promise<{
  user: UserPublic;
  accessToken: string;
  refreshToken: string;
}> {
  const accessToken = signAccessToken(user);
  const rawRefresh = crypto.randomBytes(48).toString('hex');
  const familyId = existingFamilyId ?? crypto.randomUUID();
  const expiresAt = new Date(Date.now() + REFRESH_MAX_AGE_MS);

  await TokenRepo.insert({
    userId: user.id,
    tokenHash: hashToken(rawRefresh),
    familyId,
    expiresAt,
  });

  return { user, accessToken, refreshToken: rawRefresh };
}

export const AuthService = {
  async login(email: string, password: string) {
    const row = await UserRepo.findByEmail(email);
    if (!row) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }
    if (!row.is_active) {
      throw new AppError(403, 'ACCOUNT_DISABLED', 'Your account has been disabled. Contact support.');
    }
    const valid = await bcrypt.compare(password, row.password_hash);
    if (!valid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }
    return issueSession(mapUserRowToPublic(row));
  },

  async signupCustomer(input: {
    fullName: string;
    email: string;
    phone: string;
    password: string;
  }) {
    const email = normalizeEmail(input.email);
    const phone = normalizeIndianPhone(input.phone) ?? input.phone.trim();
    const fullName = formatDisplayName(input.fullName);
    const existing = await UserRepo.findByEmail(email);
    if (existing) {
      throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
    }
    const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);
    const created = await UserRepo.createCustomer({
      fullName,
      email,
      phone,
      passwordHash,
    });
    return issueSession(mapUserRowToPublic(created));
  },

  async createDriverByAdmin(input: {
    fullName: string;
    email: string;
    phone: string;
    tempPassword: string;
    vehicleType: VehicleType;
    vehicleNumber: string;
    startLat: number;
    startLng: number;
  }): Promise<UserPublic> {
    const email = normalizeEmail(input.email);
    const phone = normalizeIndianPhone(input.phone) ?? input.phone.trim();
    const fullName = formatDisplayName(input.fullName);
    const existing = await UserRepo.findByEmail(email);
    if (existing) {
      throw new AppError(409, 'EMAIL_EXISTS', 'A user with this email already exists.');
    }
    const passwordHash = await bcrypt.hash(input.tempPassword, BCRYPT_ROUNDS);
    const created = await UserRepo.createDriver({
      fullName,
      email,
      phone,
      passwordHash,
      vehicleType: input.vehicleType,
      vehicleNumber: input.vehicleNumber,
      startLat: input.startLat,
      startLng: input.startLng,
    });
    return mapUserRowToPublic(created);
  },

  async refresh(
    rawRefreshToken: string | undefined,
    ctx?: { ipAddress: string | null; userAgent: string | null },
  ) {
    if (!rawRefreshToken) {
      throw new AppError(401, 'REFRESH_TOKEN_MISSING', 'Session expired. Please sign in again.');
    }

    const tokenHash = hashToken(rawRefreshToken);
    const stored = await TokenRepo.findByHash(tokenHash);
    if (!stored) {
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Session expired. Please sign in again.');
    }

    // Reuse detection: if an already-revoked token is replayed, revoke the entire family
    if (stored.revoked_at !== null) {
      await TokenRepo.revokeFamily(stored.family_id);
      const owner = await UserRepo.findById(stored.user_id);
      await AuditService.record({
        eventType: 'TOKEN_REUSE_DETECTED',
        actorId: stored.user_id,
        actorEmail: owner?.email ?? null,
        actorRole: owner?.role ?? null,
        targetType: 'SESSION',
        targetId: stored.family_id,
        result: 'BLOCKED',
        ipAddress: ctx?.ipAddress ?? null,
        userAgent: ctx?.userAgent ?? null,
      });
      throw new AppError(
        401,
        'TOKEN_REUSE_DETECTED',
        'Session was invalidated for security. Please sign in again.',
      );
    }

    if (stored.expires_at.getTime() < Date.now()) {
      await TokenRepo.revokeById(stored.id);
      throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Session expired. Please sign in again.');
    }

    const userRow = await UserRepo.findById(stored.user_id);
    if (!userRow || !userRow.is_active) {
      await TokenRepo.revokeFamily(stored.family_id);
      throw new AppError(401, 'ACCOUNT_UNAVAILABLE', 'Account is inactive or unavailable.');
    }

    // Rotate: revoke old refresh token and mint replacement in same family
    await TokenRepo.revokeById(stored.id);
    return issueSession(mapUserRowToPublic(userRow), stored.family_id);
  },

  async logout(
    rawRefreshToken: string | undefined,
    ctx?: { ipAddress: string | null; userAgent: string | null },
  ): Promise<void> {
    if (!rawRefreshToken) return;
    const stored = await TokenRepo.findByHash(hashToken(rawRefreshToken));
    if (stored) {
      await TokenRepo.revokeFamily(stored.family_id);
      const owner = await UserRepo.findById(stored.user_id);
      await AuditService.record({
        eventType: 'LOGOUT',
        actorId: stored.user_id,
        actorEmail: owner?.email ?? null,
        actorRole: owner?.role ?? null,
        targetType: 'SESSION',
        targetId: stored.family_id,
        result: 'SUCCESS',
        ipAddress: ctx?.ipAddress ?? null,
        userAgent: ctx?.userAgent ?? null,
      });
    }
  },

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    ctx?: { ipAddress: string | null; userAgent: string | null },
  ) {
    const pwPolicy = validatePasswordRules(newPassword, 'New password');
    if (!pwPolicy.valid) {
      throw new AppError(400, 'WEAK_PASSWORD', pwPolicy.error!);
    }
    const row = await UserRepo.findById(userId);
    if (!row || !row.is_active) {
      throw new AppError(401, 'UNAUTHORIZED', 'Account not found.');
    }
    const matches = await bcrypt.compare(currentPassword, row.password_hash);
    if (!matches) {
      throw new AppError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect.');
    }
    if (currentPassword === newPassword || (await bcrypt.compare(newPassword, row.password_hash))) {
      throw new AppError(
        400,
        'PASSWORD_UNCHANGED',
        'New password must be different from your current or temporary password.',
      );
    }
    const nextHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    const updated = await UserRepo.updatePassword(userId, nextHash);
    if (!updated) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User not found.');
    }
    await AuditService.record({
      eventType: 'PASSWORD_CHANGED',
      actorId: updated.id,
      actorEmail: updated.email,
      actorRole: updated.role,
      targetType: 'USER',
      targetId: updated.id,
      result: 'SUCCESS',
      ipAddress: ctx?.ipAddress ?? null,
      userAgent: ctx?.userAgent ?? null,
    });
    await TokenRepo.revokeAllForUser(userId);
    return issueSession(mapUserRowToPublic(updated));
  },
};
