import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import { z } from 'zod';
import {
  ACTIVE_DRIVER_ORDER_STATUSES,
  type GeofencePromptEvent,
  type LiveDriverPosition,
  type UserPublic,
} from '@aerotrack/shared';
import { isAllowedOrigin } from '../middleware/csrf.ts';
import { ACCESS_COOKIE_NAME, verifyAccessToken } from '../services/auth.service.ts';
import { mapUserRowToPublic, UserRepo } from '../repositories/user.repo.ts';
import { OrderRepo } from '../repositories/order.repo.ts';
import { DriverPositionCache } from '../lib/redis.ts';
import { TelemetryService } from '../services/telemetry.service.ts';
import { logger } from '../lib/logger.ts';

interface AuthedSocket extends Socket {
  data: {
    user: UserPublic;
  };
}

type AckFn = (response: {
  ok: boolean;
  code?: string;
  message?: string;
  room?: string;
  latestDriverPosition?: LiveDriverPosition | null;
  position?: LiveDriverPosition;
  geofence?: GeofencePromptEvent | null;
}) => void;

const OrderJoinSchema = z.object({
  orderId: z.string().uuid('Invalid order identifier.'),
});

const DriverLocationSchema = z.object({
  orderId: z.string().uuid().optional().nullable(),
  lat: z.number().finite(),
  lng: z.number().finite(),
  speedKmh: z.number().finite().optional(),
  headingDeg: z.number().finite().optional(),
});

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    if (key) result[key] = val;
  }
  return result;
}

export function attachSocketServer(
  httpServer: HttpServer,
  options?: { telemetryMinIntervalMs?: number },
): Server {
  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (isAllowedOrigin(origin)) {
          callback(null, true);
        } else {
          callback(new Error('CORS_ORIGIN_DENIED'));
        }
      },
      credentials: true,
    },
  });

  // Strict JWT cookie verification on Socket.IO handshake
  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const token = cookies[ACCESS_COOKIE_NAME];
      if (!token) {
        return next(new Error('UNAUTHORIZED: Authentication cookie missing'));
      }

      const payload = verifyAccessToken(token);
      if (!payload) {
        return next(new Error('UNAUTHORIZED: Invalid or expired access token'));
      }

      const userRow = await UserRepo.findById(payload.sub);
      if (!userRow || !userRow.is_active) {
        return next(new Error('UNAUTHORIZED: Account inactive'));
      }
      if (userRow.must_change_password) {
        return next(new Error('PASSWORD_CHANGE_REQUIRED: Change temporary password first'));
      }

      (socket as AuthedSocket).data.user = mapUserRowToPublic(userRow);
      next();
    } catch (err) {
      logger.warn({ err }, 'Socket handshake authentication error');
      next(new Error('UNAUTHORIZED: Handshake failed'));
    }
  });

  io.on('connection', (rawSocket) => {
    const socket = rawSocket as AuthedSocket;
    const user = socket.data.user;

    // Auto-join strictly role-scoped private rooms
    if (user.role === 'ADMIN') {
      void socket.join('admin:all');
    } else if (user.role === 'DRIVER') {
      void socket.join(`driver:${user.id}`);
    } else if (user.role === 'CUSTOMER') {
      void socket.join(`customer:${user.id}`);
    }

    // Admin room join — strictly ADMIN only
    socket.on('admin:join', (ack?: AckFn) => {
      if (user.role !== 'ADMIN') {
        ack?.({ ok: false, code: 'FORBIDDEN', message: 'Admin role required.' });
        return;
      }
      void socket.join('admin:all');
      ack?.({ ok: true, room: 'admin:all' });
    });

    // Order room join — strictly verified against Postgres ownership; returns latest Redis position on join/reconnect
    socket.on('order:join', async (payload: unknown, ack?: AckFn) => {
      const parsed = OrderJoinSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, code: 'VALIDATION_ERROR', message: 'Invalid orderId.' });
        return;
      }

      try {
        const ownership = await OrderRepo.findRawOwnership(parsed.data.orderId);
        if (!ownership) {
          ack?.({ ok: false, code: 'ORDER_NOT_FOUND', message: 'Order not found.' });
          return;
        }

        const isAllowed =
          user.role === 'ADMIN' ||
          (user.role === 'CUSTOMER' && ownership.customerId === user.id) ||
          (user.role === 'DRIVER' && ownership.driverId === user.id);

        if (!isAllowed) {
          ack?.({
            ok: false,
            code: 'FORBIDDEN',
            message: 'You do not have permission to subscribe to this order.',
          });
          return;
        }

        const room = `order:${ownership.id}`;
        await socket.join(room);

        let latestDriverPosition: LiveDriverPosition | null = null;
        if (
          ownership.driverId &&
          ACTIVE_DRIVER_ORDER_STATUSES.includes(ownership.status)
        ) {
          latestDriverPosition =
            (await DriverPositionCache.get(ownership.driverId)) ??
            (await OrderRepo.getDriverLatestPositionFallback(ownership.driverId, ownership.id));
        }

        ack?.({ ok: true, room, latestDriverPosition });
      } catch (err) {
        logger.error({ err }, 'order:join error');
        ack?.({ ok: false, code: 'INTERNAL_SERVER_ERROR', message: 'Unable to join order room.' });
      }
    });

    socket.on('order:leave', async (payload: unknown, ack?: AckFn) => {
      const parsed = OrderJoinSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, code: 'VALIDATION_ERROR', message: 'Invalid orderId.' });
        return;
      }
      const room = `order:${parsed.data.orderId}`;
      await socket.leave(room);
      ack?.({ ok: true, room });
    });

    // Driver telemetry emission — strictly DRIVER only, validated via TelemetryService
    socket.on('driver:location', async (payload: unknown, ack?: AckFn) => {
      if (user.role !== 'DRIVER') {
        ack?.({
          ok: false,
          code: 'FORBIDDEN',
          message: 'Only drivers may broadcast location telemetry.',
        });
        return;
      }

      const parsed = DriverLocationSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, code: 'VALIDATION_ERROR', message: 'Invalid location payload.' });
        return;
      }

      try {
        const result = await TelemetryService.processDriverPing(user, parsed.data, io, {
          minPingIntervalMs: options?.telemetryMinIntervalMs,
        });
        ack?.(result);
      } catch (err) {
        logger.error({ err, driverId: user.id }, 'driver:location handler error');
        ack?.({
          ok: false,
          code: 'INTERNAL_SERVER_ERROR',
          message: 'Unable to process location ping.',
        });
      }
    });
  });

  return io;
}

export function disconnectDriverSockets(io: Server | undefined, driverId: string): void {
  if (!io) return;
  io.in(`driver:${driverId}`).disconnectSockets(true);
}
