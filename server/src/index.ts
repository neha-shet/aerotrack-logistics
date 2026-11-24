import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { config } from './config/env.ts';
import { checkDbHealth, closeDbPool } from './db/pool.ts';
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
  telemetryMinIntervalMs?: number;
}) {
  const app = express();
  app.use(helmet());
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

  app.use('/api/v1/auth', createAuthRouter({ loginRateLimitMax: options?.loginRateLimitMax }));
  let ioRef: ReturnType<typeof attachSocketServer> | undefined;
  app.use('/api/v1', createRbacRouter(() => ioRef));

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
}
