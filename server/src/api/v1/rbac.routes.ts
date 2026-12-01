import { Router } from 'express';
import type { Server as SocketServer } from 'socket.io';
import { z } from 'zod';
import {
  AUDIT_EVENT_TYPES,
  BENGALURU_HUBS,
  formatDisplayName,
  isCommonPassword,
  isValidEmail,
  isValidIndianPhone,
  isWithinBengaluru,
  normalizeEmail,
  normalizeIndianPhone,
  ORDER_STATUSES,
  PACKAGE_TYPES,
} from '@aerotrack/shared';
import { requireAuth, requirePasswordChanged, requireRole } from '../../middleware/auth.ts';
import { createRateLimiter } from '../../middleware/rateLimit.ts';
import { AppError } from '../../middleware/errorHandler.ts';
import { OrderRepo } from '../../repositories/order.repo.ts';
import { UserRepo, mapUserRowToPublic } from '../../repositories/user.repo.ts';
import { AuditService, extractRequestContext } from '../../services/audit.service.ts';
import { LoginProtectionService } from '../../services/loginProtection.service.ts';
import { AuthService } from '../../services/auth.service.ts';
import { GeocodeService } from '../../services/geocode.service.ts';
import { RoutingService } from '../../services/routing.service.ts';
import { OrderService } from '../../services/order.service.ts';
import { checkDbHealth } from '../../db/pool.ts';
import { checkRedisHealth } from '../../lib/redis.ts';
import { disconnectDriverSockets } from '../../sockets/index.ts';

const UuidParamSchema = z.string().uuid('Invalid identifier format.');

const PackageTypeEnum = z.enum(PACKAGE_TYPES);
const OrderStatusEnum = z.enum(ORDER_STATUSES);

const CreateDriverSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Driver name must be at least 2 characters.')
    .max(120)
    .transform(formatDisplayName),
  email: z
    .string()
    .trim()
    .refine(isValidEmail, 'Please enter a valid email address.')
    .transform(normalizeEmail),
  phone: z
    .string()
    .trim()
    .refine(isValidIndianPhone, 'Please enter a valid 10-digit Indian phone number starting with 6-9.')
    .transform((val) => normalizeIndianPhone(val)!),
  tempPassword: z
    .string()
    .min(8, 'Temporary password must be at least 8 characters.')
    .max(128, 'Temporary password must be 128 characters or fewer.')
    .refine((pw) => !isCommonPassword(pw), 'Temporary password is too common. Choose a stronger password.'),
  vehicleType: z.enum(['TWO_WHEELER', 'CARGO_AUTO', 'MINI_TRUCK']),
  vehicleNumber: z
    .string()
    .trim()
    .regex(/^KA-\d{2}-[A-Z]{1,2}-\d{4}$/i, 'Vehicle number must follow Karnataka format (e.g. KA-01-AB-1234).'),
  startLat: z.number().optional(),
  startLng: z.number().optional(),
});

const EstimateOrderSchema = z.object({
  pickupLat: z.number().finite(),
  pickupLng: z.number().finite(),
  dropLat: z.number().finite(),
  dropLng: z.number().finite(),
  packageType: PackageTypeEnum,
});

const CreateOrderSchema = z
  .object({
    pickupAddress: z.string().trim().min(5, 'Please enter a pickup address.').max(255),
    pickupLat: z.number().finite(),
    pickupLng: z.number().finite(),
    dropAddress: z.string().trim().min(5, 'Please enter a drop-off address.').max(255),
    dropLat: z.number().finite(),
    dropLng: z.number().finite(),
    packageType: PackageTypeEnum,
    notes: z.string().trim().max(300).optional().nullable(),
  })
  .strict();

const AssignOrderSchema = z.object({
  driverId: z.string().uuid('Please choose a valid driver.'),
  reassign: z.boolean().optional().default(false),
});

const CancelOrderSchema = z.object({
  reason: z.string().trim().max(300).optional(),
});

const DriverTransitionSchema = z.object({
  toStatus: OrderStatusEnum,
  note: z.string().trim().max(300).optional(),
  lat: z.number().finite().optional(),
  lng: z.number().finite().optional(),
});

const CompleteOrderSchema = z.object({
  otp: z
    .string()
    .trim()
    .regex(/^\d{4}$/, 'Delivery OTP must be a 4-digit number.'),
  lat: z.number().finite().optional(),
  lng: z.number().finite().optional(),
});

const AvailabilitySchema = z.object({
  isOnline: z.boolean(),
});

const DriverStatusSchema = z.object({
  isActive: z.boolean(),
});

const AdminOrdersQuerySchema = z.object({
  status: z.union([OrderStatusEnum, z.literal('ALL')]).optional(),
  search: z.string().trim().max(120).optional(),
  dateFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'dateFrom must be YYYY-MM-DD')
    .optional()
    .or(z.literal('')),
  dateTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'dateTo must be YYYY-MM-DD')
    .optional()
    .or(z.literal('')),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
});

const FORBIDDEN_CLIENT_ORDER_FIELDS = [
  'price',
  'priceInr',
  'driverPayoutInr',
  'distanceKm',
  'estimatedDurationMin',
  'status',
  'deliveryOtp',
  'delivery_otp_hash',
];

export function createRbacRouter(getIo?: () => SocketServer | undefined): Router {
  const router = Router();

  const geocodeLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 30,
    keyPrefix: 'geocode-proxy',
    message: 'Too many address lookup requests. Please wait a moment and try again.',
  });

  // ---------------- Bengaluru Geocoding Proxy ----------------
  router.get('/geocode/search', requireAuth, requirePasswordChanged, geocodeLimiter, async (req, res, next) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (q.length < 3) {
        res.status(200).json({ suggestions: [] });
        return;
      }
      const suggestions = await GeocodeService.searchBengaluru(q);
      res.status(200).json({ suggestions });
    } catch (err) {
      next(err);
    }
  });

  router.get('/geocode/reverse', requireAuth, requirePasswordChanged, geocodeLimiter, async (req, res, next) => {
    try {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Valid lat and lng query parameters are required.');
      }
      const suggestion = await GeocodeService.reverseBengaluru(lat, lng);
      res.status(200).json({ suggestion });
    } catch (err) {
      next(err);
    }
  });

  // ---------------- Server-side Estimate & Order Creation ----------------
  router.post(
    '/orders/estimate',
    requireAuth,
    requirePasswordChanged,
    requireRole('CUSTOMER', 'ADMIN'),
    async (req, res, next) => {
      try {
        const parsed = EstimateOrderSchema.parse(req.body);
        const estimate = await RoutingService.estimateRoute(parsed);
        res.status(200).json({ estimate });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/orders',
    requireAuth,
    requirePasswordChanged,
    requireRole('CUSTOMER'),
    async (req, res, next) => {
      try {
        if (req.body && typeof req.body === 'object') {
          const forbidden = FORBIDDEN_CLIENT_ORDER_FIELDS.find((key) => key in req.body);
          if (forbidden) {
            throw new AppError(
              400,
              'CLIENT_COMPUTED_FIELD_FORBIDDEN',
              `Field "${forbidden}" is computed on the server and cannot be supplied by the client.`,
            );
          }
        }
        const parsed = CreateOrderSchema.parse(req.body);
        const order = await OrderService.createOrder(req.user!, parsed, getIo?.());
        res.status(201).json({ order });
      } catch (err) {
        next(err);
      }
    },
  );

  // ---------------- Order Detail & Lifecycle Transitions ----------------
  router.get('/orders/:id', requireAuth, requirePasswordChanged, async (req, res, next) => {
    try {
      const orderId = UuidParamSchema.parse(req.params.id);
      const ownership = await OrderRepo.findRawOwnership(orderId);
      if (!ownership) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }

      const user = req.user!;
      if (user.role === 'CUSTOMER' && ownership.customerId !== user.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only view your own orders.');
      }
      if (user.role === 'DRIVER' && ownership.driverId !== user.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only view orders assigned to you.');
      }

      const order = await OrderRepo.findByIdForViewer(orderId, user.role, user.id);
      if (order && (!order.routeCoordinates || order.routeCoordinates.length <= 2)) {
        try {
          const est = await RoutingService.estimateRoute({
            pickupLat: order.pickupLat,
            pickupLng: order.pickupLng,
            dropLat: order.dropLat,
            dropLng: order.dropLng,
            packageType: order.packageType,
          });
          order.routeCoordinates = est.coordinates;
          if (est.source === 'osrm' && est.coordinates.length > 2) {
            void OrderRepo.saveRouteCoordinates(order.id, est.coordinates);
          }
        } catch {
          // Keep existing value if route estimate unavailable
        }
      }
      res.status(200).json({ order });
    } catch (err) {
      next(err);
    }
  });

  // Live tracking state for an order (for reconnect refetch; same strict ownership RBAC)
  router.get('/orders/:id/tracking', requireAuth, requirePasswordChanged, async (req, res, next) => {
    try {
      const orderId = UuidParamSchema.parse(req.params.id);
      const ownership = await OrderRepo.findRawOwnership(orderId);
      if (!ownership) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }

      const user = req.user!;
      if (user.role === 'CUSTOMER' && ownership.customerId !== user.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only track your own orders.');
      }
      if (user.role === 'DRIVER' && ownership.driverId !== user.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only track orders assigned to you.');
      }

      const order = await OrderRepo.findByIdForViewer(orderId, user.role, user.id);
      res.status(200).json({
        orderId,
        status: order?.status,
        latestDriverPosition: order?.latestDriverPosition ?? null,
        routeCoordinates: order?.routeCoordinates ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/orders/:id/cancel',
    requireAuth,
    requirePasswordChanged,
    requireRole('CUSTOMER', 'ADMIN', 'DRIVER'),
    async (req, res, next) => {
      try {
        const orderId = UuidParamSchema.parse(req.params.id);
        const parsed = CancelOrderSchema.parse(req.body ?? {});
        const result = await OrderService.cancelOrder(req.user!, orderId, parsed.reason, getIo?.());
        const ctx = extractRequestContext(req);
        await AuditService.record({
          eventType: 'ORDER_CANCELLED',
          actorId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          targetType: 'ORDER',
          targetId: orderId,
          result: 'SUCCESS',
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
          metadata: { orderNumber: result.order.orderNumber, reason: parsed.reason ?? null },
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/orders/:id/transition',
    requireAuth,
    requirePasswordChanged,
    requireRole('DRIVER'),
    async (req, res, next) => {
      try {
        const orderId = UuidParamSchema.parse(req.params.id);
        const parsed = DriverTransitionSchema.parse(req.body);
        if (parsed.toStatus === 'FAILED' && (!parsed.note || parsed.note.trim().length < 3)) {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'Please provide a brief reason (at least 3 characters) when reporting a delivery problem.',
          );
        }
        const result = await OrderService.driverTransition(req.user!, orderId, parsed, getIo?.());
        if (parsed.toStatus === 'FAILED' && !result.idempotent) {
          const ctx = extractRequestContext(req);
          await AuditService.record({
            eventType: 'ORDER_FAILED',
            actorId: req.user!.id,
            actorEmail: req.user!.email,
            actorRole: req.user!.role,
            targetType: 'ORDER',
            targetId: orderId,
            result: 'SUCCESS',
            ipAddress: ctx.ipAddress,
            userAgent: ctx.userAgent,
            metadata: {
              orderNumber: result.order.orderNumber,
              reason: parsed.note?.trim() ?? null,
            },
          });
        }
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/orders/:id/complete',
    requireAuth,
    requirePasswordChanged,
    requireRole('DRIVER'),
    async (req, res, next) => {
      try {
        const orderId = UuidParamSchema.parse(req.params.id);
        const parsed = CompleteOrderSchema.parse(req.body);
        const result = await OrderService.completeWithOtp(req.user!, orderId, parsed, getIo?.());
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // ---------------- Customer Scoped Routes ----------------
  router.get(
    '/customer/orders',
    requireAuth,
    requirePasswordChanged,
    requireRole('CUSTOMER'),
    async (req, res, next) => {
      try {
        const orders = await OrderRepo.listForCustomer(req.user!.id);
        res.status(200).json({ orders });
      } catch (err) {
        next(err);
      }
    },
  );

  // ---------------- Driver Scoped Routes ----------------
  router.get(
    '/driver/orders',
    requireAuth,
    requirePasswordChanged,
    requireRole('DRIVER'),
    async (req, res, next) => {
      try {
        const [orders, stats] = await Promise.all([
          OrderRepo.listForDriver(req.user!.id),
          OrderRepo.getDriverTodayStats(req.user!.id),
        ]);
        res.status(200).json({ orders, ...stats });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/driver/availability',
    requireAuth,
    requirePasswordChanged,
    requireRole('DRIVER'),
    async (req, res, next) => {
      try {
        const parsed = AvailabilitySchema.parse(req.body);
        const result = await OrderService.setDriverAvailability(req.user!, parsed.isOnline, getIo?.());
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  // ---------------- Admin Scoped Routes ----------------
  router.get(
    '/admin/orders',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (req, res, next) => {
      try {
        const parsed = AdminOrdersQuerySchema.parse(req.query);
        const hasFilters =
          Boolean(parsed.status) ||
          Boolean(parsed.search) ||
          Boolean(parsed.dateFrom) ||
          Boolean(parsed.dateTo) ||
          Boolean(parsed.page) ||
          Boolean(parsed.pageSize);

        if (!hasFilters) {
          const orders = await OrderRepo.listAllForAdmin(req.user!.id);
          res.status(200).json({
            orders,
            total: orders.length,
            page: 1,
            pageSize: Math.max(orders.length, 15),
            totalPages: 1,
          });
          return;
        }

        const result = await OrderRepo.listForAdminFiltered(req.user!.id, {
          status: parsed.status,
          search: parsed.search,
          dateFrom: parsed.dateFrom || undefined,
          dateTo: parsed.dateTo || undefined,
          page: parsed.page,
          pageSize: parsed.pageSize,
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/orders/:id/eligible-drivers',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (req, res, next) => {
      try {
        const orderId = UuidParamSchema.parse(req.params.id);
        const order = await OrderRepo.findByIdForViewer(orderId, 'ADMIN', req.user!.id);
        if (!order) {
          throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
        }
        const drivers = await OrderRepo.listEligibleDriversForPickup(order.pickupLat, order.pickupLng);
        res.status(200).json({ drivers });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/admin/orders/:id/assign',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (req, res, next) => {
      try {
        const orderId = UuidParamSchema.parse(req.params.id);
        const parsed = AssignOrderSchema.parse(req.body);
        const result = await OrderService.assignDriver(
          req.user!,
          orderId,
          parsed.driverId,
          { reassign: parsed.reassign },
          getIo?.(),
        );
        const ctx = extractRequestContext(req);
        await AuditService.record({
          eventType: 'ORDER_ASSIGNED',
          actorId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          targetType: 'ORDER',
          targetId: orderId,
          result: 'SUCCESS',
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
          metadata: {
            orderNumber: result.order.orderNumber,
            driverId: parsed.driverId,
            reassign: parsed.reassign,
          },
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/live-fleet',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (_req, res, next) => {
      try {
        const fleet = await OrderRepo.getAdminLiveFleet();
        res.status(200).json(fleet);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/analytics',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (_req, res, next) => {
      try {
        const analytics = await OrderRepo.getAdminAnalytics();
        res.status(200).json(analytics);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get(
    '/admin/drivers',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (_req, res, next) => {
      try {
        const drivers = await UserRepo.listDrivers();
        res.status(200).json({ drivers });
      } catch (err) {
        next(err);
      }
    },
  );

  router.post(
    '/admin/drivers',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (req, res, next) => {
      try {
        const parsed = CreateDriverSchema.parse(req.body);
        const defaultHub = BENGALURU_HUBS[0]!;
        const startLat = parsed.startLat ?? defaultHub.lat;
        const startLng = parsed.startLng ?? defaultHub.lng;
        if (!isWithinBengaluru(startLat, startLng)) {
          throw new AppError(400, 'OUT_OF_SERVICE_AREA', 'Driver starting coordinates must be within Bengaluru.');
        }

        const driver = await AuthService.createDriverByAdmin({
          fullName: parsed.fullName,
          email: parsed.email,
          phone: parsed.phone,
          tempPassword: parsed.tempPassword,
          vehicleType: parsed.vehicleType,
          vehicleNumber: parsed.vehicleNumber,
          startLat,
          startLng,
        });
        const ctx = extractRequestContext(req);
        await AuditService.record({
          eventType: 'DRIVER_CREATED',
          actorId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          targetType: 'USER',
          targetId: driver.id,
          result: 'SUCCESS',
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
          metadata: { driverEmail: driver.email, vehicleNumber: driver.vehicleNumber },
        });
        res.status(201).json({ driver });
      } catch (err) {
        next(err);
      }
    },
  );

  router.patch(
    '/admin/drivers/:id/status',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (req, res, next) => {
      try {
        const driverId = UuidParamSchema.parse(req.params.id);
        const parsed = DriverStatusSchema.parse(req.body);
        const updatedRow = await UserRepo.setDriverActiveStatus(driverId, parsed.isActive);
        if (!updatedRow) {
          throw new AppError(404, 'DRIVER_NOT_FOUND', 'Driver not found.');
        }
        if (!parsed.isActive) {
          disconnectDriverSockets(getIo?.(), driverId);
        }
        const ctx = extractRequestContext(req);
        await AuditService.record({
          eventType: 'DRIVER_STATUS_CHANGED',
          actorId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          targetType: 'USER',
          targetId: driverId,
          result: 'SUCCESS',
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
          metadata: { driverEmail: updatedRow.email, isActive: parsed.isActive },
        });
        res.status(200).json({ driver: mapUserRowToPublic(updatedRow) });
      } catch (err) {
        next(err);
      }
    },
  );

  // Admin-only Security Audit Log (Activity)
  const AuditLogsQuerySchema = z.object({
    user: z.string().trim().max(120).optional(),
    eventType: z.union([z.enum(AUDIT_EVENT_TYPES), z.literal('ALL')]).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
  });

  router.get(
    '/admin/audit-logs',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (req, res, next) => {
      try {
        const parsed = AuditLogsQuerySchema.parse(req.query);
        const result = await AuditService.listPaginated({
          user: parsed.user,
          eventType: parsed.eventType ?? 'ALL',
          page: parsed.page,
          pageSize: parsed.pageSize,
        });
        res.status(200).json(result);
      } catch (err) {
        next(err);
      }
    },
  );

  const ClearLockoutSchema = z
    .object({
      email: z.string().trim().optional(),
      ip: z.string().trim().optional(),
    })
    .refine((d) => Boolean(d.email || d.ip), 'Provide an email address or IP address to clear.');

  router.post(
    '/admin/security/clear-lockout',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (req, res, next) => {
      try {
        const parsed = ClearLockoutSchema.parse(req.body);
        await LoginProtectionService.clearLockout(parsed.email, parsed.ip);
        const ctx = extractRequestContext(req);
        await AuditService.record({
          eventType: 'LOGIN_LOCKOUT_CLEARED',
          actorId: req.user!.id,
          actorEmail: req.user!.email,
          actorRole: req.user!.role,
          targetType: 'SESSION',
          targetId: parsed.email || parsed.ip || null,
          result: 'SUCCESS',
          ipAddress: ctx.ipAddress,
          userAgent: ctx.userAgent,
          metadata: {
            clearedEmail: parsed.email ?? null,
            clearedIp: parsed.ip ?? null,
          },
        });
        res.status(200).json({ ok: true });
      } catch (err) {
        next(err);
      }
    },
  );

  // Hidden Admin-only internal health diagnostics (/internal/health)
  router.get(
    '/internal/health',
    requireAuth,
    requirePasswordChanged,
    requireRole('ADMIN'),
    async (_req, res, next) => {
      try {
        const [db, redis] = await Promise.all([checkDbHealth(), checkRedisHealth()]);
        res.status(db.ok ? 200 : 503).json({
          status: db.ok && redis.ok ? 'healthy' : 'degraded',
          uptimeSeconds: Math.round(process.uptime()),
          timestamp: new Date().toISOString(),
          database: db,
          redis,
        });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
