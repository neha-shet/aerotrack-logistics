import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './config/env.ts';
import { checkDbHealth, closeDbPool } from './db/pool.ts';
import { runStartupBootstrap } from './db/bootstrap.ts';
import { createAuthRouter } from './api/v1/auth.routes.ts';
import { createRbacRouter } from './api/v1/rbac.routes.ts';
import { csrfProtection, isAllowedOrigin } from './middleware/csrf.ts';
import { AppError, errorHandler } from './middleware/errorHandler.ts';
import { attachSocketServer } from './sockets/index.ts';
import { flushLocationHistoryBatch, stopTelemetryTimers } from './services/telemetry.service.ts';
import { closeRedisClient } from './lib/redis.ts';
import { logger } from './lib/logger.ts';

export function createServerApp(options?: {
  loginRateLimitMax?: number;
  lockoutMaxAttempts?: number;
  lockoutDurationMs?: number;
  telemetryMinIntervalMs?: number;
}) {
  const app = express();

  // Trust Render / reverse-proxy only when explicitly configured (1 hop in prod, disabled in local dev/test)
  app.set('trust proxy', config.trustProxy);

  const envOrigins = [
    ...config.clientOrigin.split(',').map((o) => o.trim()),
    ...(config.apiOrigin ? [config.apiOrigin.trim()] : []),
  ].filter(Boolean);

  const wsOrigins = envOrigins
    .map((o) => o.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:'))
    .filter((o) => o.startsWith('ws:') || o.startsWith('wss:'));

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'blob:', config.mapTileOrigin],
          connectSrc: ["'self'", ...envOrigins, ...wsOrigins],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          upgradeInsecureRequests: config.nodeEnv === 'production' ? [] : null,
        },
      },
      frameguard: { action: 'deny' },
      hsts:
        config.nodeEnv === 'production'
          ? { maxAge: 31_536_000, includeSubDomains: true, preload: true }
          : false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );

  // Allow geolocation strictly for self (used by driver GPS tracking and customer pickup locator)
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
    next();
  });

  app.use(
    cors({
      origin(origin, callback) {
        if (isAllowedOrigin(origin)) {
          callback(null, true);
        } else {
          callback(new AppError(403, 'CORS_ORIGIN_DENIED', 'Origin is not allowed by CORS policy.'));
        }
      },
      credentials: true,
      allowedHeaders: ['Content-Type', 'X-Requested-With'],
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    }),
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/v1', csrfProtection);

  app.get('/api/v1/health', async (_req, res) => {
    const db = await checkDbHealth();
    res.status(db.ok ? 200 : 503).json({
      status: db.ok ? 'ok' : 'degraded',
      service: 'aerotrack-api',
      database: db.ok ? 'connected' : 'unavailable',
      postgis: db.postgisVersion ?? null,
    });
  });

  app.use(
    '/api/v1/auth',
    createAuthRouter({
      loginRateLimitMax: options?.loginRateLimitMax,
      lockoutMaxAttempts: options?.lockoutMaxAttempts,
      lockoutDurationMs: options?.lockoutDurationMs,
    }),
  );
  let ioRef: ReturnType<typeof attachSocketServer> | undefined;
  app.use('/api/v1', createRbacRouter(() => ioRef));

  // Serve built frontend SPA in production (or when SERVE_STATIC=true) with identical security headers
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const appsDistDir = path.resolve(__dirname, '../../apps/dist');
  if (config.serveStatic && fs.existsSync(appsDistDir)) {
    app.use(express.static(appsDistDir, { index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/')) {
        next();
        return;
      }
      res.sendFile(path.join(appsDistDir, 'index.html'));
    });
  }

  app.use((_req, res) => {
    res.status(404).json({
      code: 'NOT_FOUND',
      message: 'The requested API endpoint does not exist.',
    });
  });

  app.use(errorHandler);

  const httpServer = http.createServer(app);
  const io = attachSocketServer(httpServer, {
    telemetryMinIntervalMs: options?.telemetryMinIntervalMs,
  });
  ioRef = io;

  return { app, httpServer, io };
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(fileURLToPath(import.meta.url)).toLowerCase() ===
    path.resolve(process.argv[1]!).toLowerCase();

if (isMain) {
  const start = async () => {
    if (process.env.RUN_MIGRATIONS_ON_START === 'true') {
      await runStartupBootstrap(process.env);
    }

    const { httpServer, io } = createServerApp();
    httpServer.listen(config.port, () => {
      logger.info({ port: config.port }, `AeroTrack API listening on http://localhost:${config.port}`);
      console.log(`AeroTrack API listening on http://localhost:${config.port}`);
    });

    const shutdown = async () => {
      stopTelemetryTimers();
      await flushLocationHistoryBatch();
      io.close();
      httpServer.close();
      await closeRedisClient();
      await closeDbPool();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  };

  start().catch((err) => {
    logger.fatal({ err }, 'Server startup failed');
    console.error('Server startup failed:', err);
    process.exit(1);
  });
}
