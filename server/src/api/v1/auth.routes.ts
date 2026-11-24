import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config/env.ts';
import {
  AuthService,
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
  setAuthCookies,
} from '../../services/auth.service.ts';
import { requireAuth } from '../../middleware/auth.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';

const LoginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
});

const SignupSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(120),
  email: z.string().trim().email('Please enter a valid email address.'),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[\d\s-]{10,16}$/, 'Please enter a valid 10-digit Indian phone number.'),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128),
});

const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required.'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters.').max(128),
});

export function createAuthRouter(options?: { loginRateLimitMax?: number }): Router {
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
      const session = await AuthService.login(parsed.email, parsed.password);
      setAuthCookies(res, session.accessToken, session.refreshToken);
      res.status(200).json({ user: session.user });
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
      const session = await AuthService.refresh(rawRefresh);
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
      await AuthService.logout(rawRefresh);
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
      const session = await AuthService.changePassword(
        req.user!.id,
        parsed.currentPassword,
        parsed.newPassword,
      );
      setAuthCookies(res, session.accessToken, session.refreshToken);
      res.status(200).json({ user: session.user });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
