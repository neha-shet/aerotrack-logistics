import { Router } from 'express';
import { z } from 'zod';
import {
  formatDisplayName,
  isCommonPassword,
  isValidEmail,
  isValidIndianPhone,
  normalizeEmail,
  normalizeIndianPhone,
} from '@aerotrack/shared';
import { config } from '../../config/env.ts';
import {
  AuthService,
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
} from '../../services/auth.service.ts';
import { AuditService, extractRequestContext } from '../../services/audit.service.ts';
import { LoginProtectionService } from '../../services/loginProtection.service.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';

const EmailSchema = z
  .string()
  .trim()
  .refine(isValidEmail, 'Please enter a valid email address.')
  .transform(normalizeEmail);

const IndianPhoneSchema = z
  .string()
  .trim()
  .refine(isValidIndianPhone, 'Please enter a valid 10-digit Indian phone number starting with 6-9.')
  .transform((val) => normalizeIndianPhone(val)!);

const LoginSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1, 'Password is required.'),
});

const SignupSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters.')
    .max(120)
    .transform(formatDisplayName),
  email: EmailSchema,
  phone: IndianPhoneSchema,
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be 128 characters or fewer.')
    .refine((pw) => !isCommonPassword(pw), 'Password is too common. Please choose a stronger, unique password.'),
});

const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
  newPassword: z
    .string()
    .min(8, 'New password must be at least 8 characters.')
    .max(128, 'New password must be 128 characters or fewer.')
    .refine((pw) => !isCommonPassword(pw), 'New password is too common. Please choose a stronger, unique password.'),
});

export function createAuthRouter(options?: {
  loginRateLimitMax?: number;
  lockoutMaxAttempts?: number;
  lockoutDurationMs?: number;
}): Router {
  const router = Router();

  const loginLimiter = createRateLimiter({
    windowMs: 60_000,
    max: options?.loginRateLimitMax ?? 15,
    keyPrefix: 'auth-login',
    message: 'Too many login attempts. Please wait a minute and try again.',
  });

  const signupLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 10,
    keyPrefix: 'auth-signup',
    message: 'Too many signup attempts. Please wait a minute and try again.',
  });

  router.post('/login', loginLimiter, async (req, res, next) => {
    try {
      const parsed = LoginSchema.parse(req.body);
      const ctx = extractRequestContext(req);
      const ip = ctx.ipAddress ?? 'unknown';

      const preLock = await LoginProtectionService.checkLockout(parsed.email, ip);
      if (preLock.locked) {
        await AuditService.record({
          eventType: 'LOGIN_LOCKED',
          actorEmail: parsed.email,
          targetType: 'SESSION',
          result: 'BLOCKED',
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
          metadata: { retryAfterSeconds: preLock.retryAfterSeconds },
        });
        res.setHeader('Retry-After', String(preLock.retryAfterSeconds));
        res.status(429).json({
          code: 'LOGIN_LOCKED',
          message: 'Too many failed login attempts. Please try again later.',
          retryAfterSeconds: preLock.retryAfterSeconds,
        });
        return;
      }

      try {
        const session = await AuthService.login(parsed.email, parsed.password);
        await LoginProtectionService.clearOnSuccess(parsed.email, ip);
        await AuditService.record({
          eventType: 'LOGIN_SUCCESS',
          actorId: session.user.id,
          actorEmail: session.user.email,
          actorRole: session.user.role,
          targetType: 'SESSION',
          targetId: session.user.id,
          result: 'SUCCESS',
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
        });
        setAuthCookies(res, session.accessToken, session.refreshToken);
        res.status(200).json({ user: session.user });
      } catch (loginErr) {
        const lockState = await LoginProtectionService.recordFailure(parsed.email, ip, {
          maxAttempts: options?.lockoutMaxAttempts ?? 5,
          lockoutDurationMs: options?.lockoutDurationMs ?? 5 * 60_000,
        });
        await AuditService.record({
          eventType: lockState.locked ? 'LOGIN_LOCKED' : 'LOGIN_FAILED',
          actorEmail: parsed.email,
          targetType: 'SESSION',
          result: lockState.locked ? 'BLOCKED' : 'FAILURE',
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
          metadata: {
            reason: loginErr instanceof AppError ? loginErr.code : 'INVALID_CREDENTIALS',
            ...(lockState.locked ? { retryAfterSeconds: lockState.retryAfterSeconds } : {}),
          },
        });
        if (lockState.locked) {
          res.setHeader('Retry-After', String(lockState.retryAfterSeconds));
          res.status(429).json({
            code: 'LOGIN_LOCKED',
            message: 'Too many failed login attempts. Please try again later.',
            retryAfterSeconds: lockState.retryAfterSeconds,
          });
          return;
        }
        throw loginErr;
      }
    } catch (err) {
      next(err);
    }
  });

  router.post('/signup', signupLimiter, async (req, res, next) => {
    try {
      const parsed = SignupSchema.parse(req.body);
      const session = await AuthService.signupCustomer(parsed);
      setAuthCookies(res, session.accessToken, session.refreshToken);
      res.status(201).json({ user: session.user });
    } catch (err) {
      next(err);
    }
  });

  router.post('/refresh', async (req, res, next) => {
    try {
      const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
      const ctx = extractRequestContext(req);
      const session = await AuthService.refresh(rawRefresh, ctx);
      setAuthCookies(res, session.accessToken, session.refreshToken);
      res.status(200).json({ user: session.user });
    } catch (err) {
      clearAuthCookies(res);
      next(err);
    }
  });

  router.post('/logout', async (req, res, next) => {
    try {
      const rawRefresh = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
      const ctx = extractRequestContext(req);
      await AuthService.logout(rawRefresh, ctx);
      clearAuthCookies(res);
      res.status(200).json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  router.get('/me', requireAuth, (req, res) => {
    res.status(200).json({
      user: req.user,
      features: {
        simulateDrive: config.nodeEnv !== 'production',
      },
    });
  });

  router.post('/change-password', requireAuth, async (req, res, next) => {
    try {
      const parsed = ChangePasswordSchema.parse(req.body);
      const ctx = extractRequestContext(req);
      const session = await AuthService.changePassword(
        req.user!.id,
        parsed.currentPassword,
        parsed.newPassword,
        ctx,
      );
      setAuthCookies(res, session.accessToken, session.refreshToken);
      res.status(200).json({ user: session.user });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
