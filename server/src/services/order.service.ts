import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Server as SocketServer } from 'socket.io';
import {
  ACTIVE_DRIVER_ORDER_STATUSES,
  canRoleTriggerTransition,
  InvalidOrderTransitionError,
  isWithinBengaluru,
  type Order,
  type OrderStatus,
  type PackageType,
  type UserPublic,
} from '@aerotrack/shared';
import { getDbPool } from '../db/pool.ts';
import { OtpDisplayCache } from '../lib/redis.ts';
import { AppError } from '../middleware/errorHandler.ts';
import { OrderRepo } from '../repositories/order.repo.ts';
import { RoutingService } from './routing.service.ts';

const BCRYPT_ROUNDS = 10;
const MAX_OTP_ATTEMPTS = 5;

const REASSIGNABLE_STATUSES: readonly OrderStatus[] = [
  'ASSIGNED',
  'ACCEPTED',
  'ARRIVED_AT_PICKUP',
];

interface LockedOrderRow {
  id: string;
  order_number: string;
  customer_id: string;
  driver_id: string | null;
  status: OrderStatus;
  delivery_otp_hash: string;
  otp_failed_attempts: number;
  otp_locked_at: Date | null;
}

function generateFourDigitOtp(): string {
  return String(crypto.randomInt(1000, 10000));
}

function emitOrderEvent(
  io: SocketServer | undefined,
  eventName: 'order:created' | 'order:assigned' | 'order:updated',
  order: Order,
  extraDriverIds: string[] = [],
) {
  if (!io) return;
  const payload = {
    orderId: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    driverId: order.driverId,
    updatedAt: order.updatedAt,
  };
  io.to('admin:all').emit(eventName, payload);
  io.to(`order:${order.id}`).emit(eventName, payload);
  io.to(`customer:${order.customerId}`).emit(eventName, payload);
  if (order.driverId) {
    io.to(`driver:${order.driverId}`).emit(eventName, payload);
  }
  for (const drvId of extraDriverIds) {
    if (drvId && drvId !== order.driverId) {
      io.to(`driver:${drvId}`).emit('order:updated', payload);
    }
  }
}

export const OrderService = {
  /**
   * Creates a new Bengaluru delivery order.
   * Distance, duration, INR fare, driver payout, and OTP are computed strictly on the server.
   * PostgreSQL persists ONLY the bcrypt hash of the 4-digit OTP.
   */
  async createOrder(
    customer: UserPublic,
    input: {
      pickupAddress: string;
      pickupLat: number;
      pickupLng: number;
      dropAddress: string;
      dropLat: number;
      dropLng: number;
      packageType: PackageType;
      notes?: string | null;
    },
    io?: SocketServer,
  ): Promise<Order> {
    if (!isWithinBengaluru(input.pickupLat, input.pickupLng)) {
      throw new AppError(400, 'OUT_OF_SERVICE_AREA', 'Pickup address must be within Bengaluru.');
    }
    if (!isWithinBengaluru(input.dropLat, input.dropLng)) {
      throw new AppError(400, 'OUT_OF_SERVICE_AREA', 'Drop-off address must be within Bengaluru.');
    }

    const estimate = await RoutingService.estimateRoute({
      pickupLat: input.pickupLat,
      pickupLng: input.pickupLng,
      dropLat: input.dropLat,
      dropLng: input.dropLng,
      packageType: input.packageType,
    });

    const plainOtp = generateFourDigitOtp();
    const otpHash = await bcrypt.hash(plainOtp, BCRYPT_ROUNDS);

    const client = await getDbPool().connect();
    let orderId: string;
    try {
      await client.query('BEGIN');

      const seqRes = await client.query<{ nextval: string }>(`SELECT nextval('order_number_seq')`);
      const orderNumber = `AT-BLR-${seqRes.rows[0]!.nextval}`;

      const hubRes = await client.query<{ id: string }>(
        `SELECT id
         FROM hubs
         WHERE is_active = TRUE
         ORDER BY ST_Distance(
           location::geography,
           ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography
         ) ASC
         LIMIT 1`,
        [input.pickupLat, input.pickupLng],
      );
      const hubId = hubRes.rows[0]?.id ?? null;

      const insertRes = await client.query<{ id: string }>(
        `INSERT INTO orders (
           order_number, customer_id, hub_id, status, package_type, notes,
           pickup_address, pickup_lat, pickup_lng, pickup_geom,
           drop_address, drop_lat, drop_lng, drop_geom,
           distance_km, estimated_duration_min, price_inr, driver_payout_inr,
           delivery_otp_hash, route_geojson
         )
         VALUES (
           $1, $2, $3, 'PLACED', $4, $5,
           $6, $7, $8, ST_SetSRID(ST_MakePoint($8, $7), 4326),
           $9, $10, $11, ST_SetSRID(ST_MakePoint($11, $10), 4326),
           $12, $13, $14, $15,
           $16, $17::jsonb
         )
         RETURNING id`,
        [
          orderNumber,
          customer.id,
          hubId,
          input.packageType,
          input.notes?.trim() || null,
          input.pickupAddress.trim(),
          input.pickupLat,
          input.pickupLng,
          input.dropAddress.trim(),
          input.dropLat,
          input.dropLng,
          estimate.distanceKm,
          estimate.durationMin,
          estimate.priceInr,
          estimate.driverPayoutInr,
          otpHash,
          JSON.stringify(estimate.coordinates),
        ],
      );
      orderId = insertRes.rows[0]!.id;

      await client.query(
        `INSERT INTO order_events (
           order_id, actor_id, actor_role, from_status, to_status, note, lat, lng, location
         )
         VALUES ($1, $2, 'CUSTOMER', NULL, 'PLACED', $3, $4, $5, ST_SetSRID(ST_MakePoint($5, $4), 4326))`,
        [orderId, customer.id, 'Order placed by customer', input.pickupLat, input.pickupLng],
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    await OtpDisplayCache.set(orderId, plainOtp);
    const created = await OrderRepo.findByIdForViewer(orderId, 'CUSTOMER', customer.id);
    if (!created) {
      throw new AppError(500, 'ORDER_LOAD_FAILED', 'Order was created but could not be loaded.');
    }
    created.deliveryOtp = plainOtp;
    emitOrderEvent(io, 'order:created', created);
    return created;
  },

  /**
   * Assigns or reassigns an eligible online idle driver to an order inside a row-locked transaction.
   * When reassign=false (default), concurrent initial assignments of a PLACED order are serialized
   * so strictly ONE succeeds and any simultaneous second assignment receives 409 ORDER_ALREADY_ASSIGNED.
   */
  async assignDriver(
    admin: UserPublic,
    orderId: string,
    driverId: string,
    options: { reassign?: boolean } = {},
    io?: SocketServer,
  ): Promise<{ order: Order; idempotent: boolean }> {
    const client = await getDbPool().connect();
    let previousDriverId: string | null = null;
    let idempotent = false;

    try {
      await client.query('BEGIN');

      const orderRes = await client.query<LockedOrderRow>(
        `SELECT id, order_number, customer_id, driver_id, status,
                delivery_otp_hash, otp_failed_attempts, otp_locked_at
         FROM orders
         WHERE id = $1
         FOR UPDATE`,
        [orderId],
      );
      const order = orderRes.rows[0];
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }

      // Idempotent double-click guard when re-submitting the exact same driver
      if (order.status === 'ASSIGNED' && order.driver_id === driverId && options.reassign) {
        await client.query('COMMIT');
        idempotent = true;
      } else {
        if (order.status === 'PLACED') {
          if (!canRoleTriggerTransition('ADMIN', 'PLACED', 'ASSIGNED')) {
            throw new InvalidOrderTransitionError('PLACED', 'ASSIGNED');
          }
        } else if (REASSIGNABLE_STATUSES.includes(order.status)) {
          if (!options.reassign) {
            throw new AppError(
              409,
              'ORDER_ALREADY_ASSIGNED',
              'This order has already been assigned to another driver.',
            );
          }
          if (order.driver_id === driverId) {
            await client.query('COMMIT');
            idempotent = true;
          }
        } else {
          throw new InvalidOrderTransitionError(
            order.status,
            'ASSIGNED',
            `Order cannot be assigned or reassigned in status ${order.status}.`,
          );
        }

        if (!idempotent) {
          previousDriverId = order.driver_id;

          // Lock target driver + latest location row
          const drvRes = await client.query<{
            id: string;
            role: string;
            full_name: string;
            is_active: boolean;
            is_online: boolean | null;
            lat: number | null;
            lng: number | null;
          }>(
            `SELECT u.id, u.role, u.full_name, u.is_active, dl.is_online, dl.lat, dl.lng
             FROM users u
             LEFT JOIN driver_locations dl ON dl.driver_id = u.id
             WHERE u.id = $1
             FOR UPDATE OF u`,
            [driverId],
          );
          const driver = drvRes.rows[0];
          if (!driver || driver.role !== 'DRIVER') {
            throw new AppError(404, 'DRIVER_NOT_FOUND', 'Selected driver does not exist.');
          }
          if (!driver.is_active) {
            throw new AppError(409, 'DRIVER_DISABLED', 'Disabled drivers cannot be assigned orders.');
          }
          if (!driver.is_online) {
            throw new AppError(409, 'DRIVER_OFFLINE', 'Driver must be online before accepting assignments.');
          }

          // Lock any active order currently held by this driver
          const busyRes = await client.query<{ id: string }>(
            `SELECT id
             FROM orders
             WHERE driver_id = $1
               AND id <> $2
               AND status = ANY($3::order_status[])
             FOR UPDATE`,
            [driverId, orderId, ACTIVE_DRIVER_ORDER_STATUSES],
          );
          if (busyRes.rows.length > 0) {
            throw new AppError(
              409,
              'DRIVER_BUSY',
              'Selected driver already has an active delivery in progress.',
            );
          }

          await client.query(
            `UPDATE orders
             SET driver_id = $2,
                 status = 'ASSIGNED',
                 assigned_at = NOW(),
                 accepted_at = NULL,
                 arrived_at_pickup_at = NULL,
                 updated_at = NOW()
             WHERE id = $1`,
            [orderId, driverId],
          );

          const note = previousDriverId
            ? `Reassigned to ${driver.full_name} by dispatch`
            : `Assigned to ${driver.full_name} by dispatch`;

          await client.query(
            `INSERT INTO order_events (
               order_id, actor_id, actor_role, from_status, to_status, note, lat, lng, location
             )
             VALUES (
               $1, $2, 'ADMIN', $3, 'ASSIGNED', $4, $5, $6,
               CASE WHEN $5::double precision IS NOT NULL AND $6::double precision IS NOT NULL
                 THEN ST_SetSRID(ST_MakePoint($6::double precision, $5::double precision), 4326)
                 ELSE NULL
               END
             )`,
            [orderId, admin.id, order.status, note, driver.lat, driver.lng],
          );

          await client.query('COMMIT');
        }
      }
    } catch (err) {
      await client.query('ROLLBACK');
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code?: string }).code === '23505'
      ) {
        throw new AppError(
          409,
          'DRIVER_BUSY',
          'Selected driver already has an active delivery in progress.',
        );
      }
      throw err;
    } finally {
      client.release();
    }

    const updated = await OrderRepo.findByIdForViewer(orderId, 'ADMIN', admin.id);
    if (!updated) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    }

    if (!idempotent) {
      emitOrderEvent(io, 'order:assigned', updated, previousDriverId ? [previousDriverId] : []);
    }

    return { order: updated, idempotent };
  },

  /**
   * Cancels an order (allowed strictly before PICKED_UP).
   * Customers can only cancel their own order; Admins must provide a cancellation reason.
   */
  async cancelOrder(
    actor: UserPublic,
    orderId: string,
    reason?: string,
    io?: SocketServer,
  ): Promise<{ order: Order; idempotent: boolean }> {
    const cleanReason = reason?.trim() || '';
    if ((actor.role === 'ADMIN' || actor.role === 'DRIVER') && cleanReason.length < 3) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'A cancellation reason of at least 3 characters is required.',
      );
    }

    const client = await getDbPool().connect();
    let previousDriverId: string | null = null;
    let idempotent = false;

    try {
      await client.query('BEGIN');

      const orderRes = await client.query<LockedOrderRow>(
        `SELECT id, order_number, customer_id, driver_id, status,
                delivery_otp_hash, otp_failed_attempts, otp_locked_at
         FROM orders
         WHERE id = $1
         FOR UPDATE`,
        [orderId],
      );
      const order = orderRes.rows[0];
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }

      if (actor.role === 'CUSTOMER' && order.customer_id !== actor.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only cancel your own orders.');
      }
      if (actor.role === 'DRIVER' && order.driver_id !== actor.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only cancel orders assigned to you.');
      }

      if (order.status === 'CANCELLED') {
        await client.query('COMMIT');
        idempotent = true;
      } else {
        if (!canRoleTriggerTransition(actor.role, order.status, 'CANCELLED')) {
          throw new InvalidOrderTransitionError(order.status, 'CANCELLED');
        }

        previousDriverId = order.driver_id;
        const storedReason =
          cleanReason || (actor.role === 'CUSTOMER' ? 'Cancelled by customer' : 'Cancelled by dispatch');

        await client.query(
          `UPDATE orders
           SET status = 'CANCELLED',
               cancel_reason = $2,
               cancelled_at = NOW(),
               updated_at = NOW()
           WHERE id = $1`,
          [orderId, storedReason],
        );

        await client.query(
          `INSERT INTO order_events (order_id, actor_id, actor_role, from_status, to_status, note)
           VALUES ($1, $2, $3, $4, 'CANCELLED', $5)`,
          [orderId, actor.id, actor.role, order.status, storedReason],
        );

        await client.query('COMMIT');
      }
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    await OtpDisplayCache.del(orderId);
    const updated = await OrderRepo.findByIdForViewer(orderId, actor.role, actor.id);
    if (!updated) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    }

    if (!idempotent) {
      emitOrderEvent(io, 'order:updated', updated, previousDriverId ? [previousDriverId] : []);
    }
    return { order: updated, idempotent };
  },

  /**
   * Advances a driver's assigned order through the strict state machine:
   * ASSIGNED -> ACCEPTED | PLACED (decline)
   * ACCEPTED -> ARRIVED_AT_PICKUP
   * ARRIVED_AT_PICKUP -> PICKED_UP
   * PICKED_UP -> IN_TRANSIT | FAILED
   * IN_TRANSIT -> FAILED (DELIVERED must use completeWithOtp)
   */
  async driverTransition(
    driver: UserPublic,
    orderId: string,
    input: {
      toStatus: OrderStatus;
      note?: string;
      lat?: number;
      lng?: number;
    },
    io?: SocketServer,
  ): Promise<{ order: Order; idempotent: boolean }> {
    if (input.toStatus === 'DELIVERED') {
      throw new AppError(
        400,
        'OTP_REQUIRED',
        'Delivery completion requires customer OTP verification via /complete.',
      );
    }

    const client = await getDbPool().connect();
    let idempotent = false;

    try {
      await client.query('BEGIN');

      const orderRes = await client.query<LockedOrderRow>(
        `SELECT id, order_number, customer_id, driver_id, status,
                delivery_otp_hash, otp_failed_attempts, otp_locked_at
         FROM orders
         WHERE id = $1
         FOR UPDATE`,
        [orderId],
      );
      const order = orderRes.rows[0];
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }

      if (order.driver_id !== driver.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only update orders assigned to you.');
      }

      // Idempotent guard if driver double-taps the same state transition button
      if (order.status === input.toStatus && input.toStatus !== 'PLACED') {
        await client.query('COMMIT');
        idempotent = true;
      } else {
        if (!canRoleTriggerTransition('DRIVER', order.status, input.toStatus)) {
          throw new InvalidOrderTransitionError(order.status, input.toStatus);
        }

        // Resolve driver coordinates for audit trail
        let evLat = input.lat ?? null;
        let evLng = input.lng ?? null;
        if (evLat === null || evLng === null) {
          const locRes = await client.query<{ lat: number; lng: number }>(
            `SELECT lat, lng FROM driver_locations WHERE driver_id = $1 LIMIT 1`,
            [driver.id],
          );
          if (locRes.rows[0]) {
            evLat = Number(locRes.rows[0].lat);
            evLng = Number(locRes.rows[0].lng);
          }
        }

        if (order.status === 'ASSIGNED' && input.toStatus === 'PLACED') {
          // Driver declined assignment -> return to PLACED queue
          await client.query(
            `UPDATE orders
             SET status = 'PLACED',
                 driver_id = NULL,
                 assigned_at = NULL,
                 updated_at = NOW()
             WHERE id = $1`,
            [orderId],
          );
        } else {
          const timestampColumn: Partial<Record<OrderStatus, string>> = {
            ACCEPTED: 'accepted_at',
            ARRIVED_AT_PICKUP: 'arrived_at_pickup_at',
            PICKED_UP: 'picked_up_at',
            IN_TRANSIT: 'in_transit_at',
            FAILED: 'failed_at',
          };
          const col = timestampColumn[input.toStatus];
          if (col) {
            await client.query(
              `UPDATE orders SET status = $2, ${col} = NOW(), updated_at = NOW() WHERE id = $1`,
              [orderId, input.toStatus],
            );
          } else {
            await client.query(
              `UPDATE orders SET status = $2, updated_at = NOW() WHERE id = $1`,
              [orderId, input.toStatus],
            );
          }
        }

        const defaultNotes: Partial<Record<OrderStatus, string>> = {
          PLACED: 'Driver declined assignment',
          ACCEPTED: 'Driver accepted the delivery',
          ARRIVED_AT_PICKUP: 'Driver arrived at pickup location',
          PICKED_UP: 'Parcel picked up from sender',
          IN_TRANSIT: 'Driver started delivery to drop-off',
          FAILED: 'Delivery marked as failed',
        };

        await client.query(
          `INSERT INTO order_events (
             order_id, actor_id, actor_role, from_status, to_status, note, lat, lng, location
           )
           VALUES (
             $1, $2, 'DRIVER', $3, $4, $5, $6, $7,
             CASE WHEN $6::double precision IS NOT NULL AND $7::double precision IS NOT NULL
               THEN ST_SetSRID(ST_MakePoint($7::double precision, $6::double precision), 4326)
               ELSE NULL
             END
           )`,
          [
            orderId,
            driver.id,
            order.status,
            input.toStatus,
            input.note?.trim() || defaultNotes[input.toStatus] || null,
            evLat,
            evLng,
          ],
        );

        await client.query('COMMIT');
      }
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    if (input.toStatus === 'FAILED') {
      await OtpDisplayCache.del(orderId);
    }

    const updated = await OrderRepo.findByIdForViewer(orderId, 'DRIVER', driver.id);
    if (!updated) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    }

    if (!idempotent) {
      emitOrderEvent(io, 'order:updated', updated, [driver.id]);
    }
    return { order: updated, idempotent };
  },

  /**
   * Completes an IN_TRANSIT delivery by verifying the 4-digit customer OTP against
   * the stored bcrypt hash in PostgreSQL. Locks out after 5 failed attempts (6th attempt -> 429 OTP_LOCKED).
   */
  async completeWithOtp(
    driver: UserPublic,
    orderId: string,
    input: { otp: string; lat?: number; lng?: number },
    io?: SocketServer,
  ): Promise<{ order: Order; idempotent: boolean }> {
    const client = await getDbPool().connect();
    let idempotent = false;

    try {
      await client.query('BEGIN');

      const orderRes = await client.query<LockedOrderRow>(
        `SELECT id, order_number, customer_id, driver_id, status,
                delivery_otp_hash, otp_failed_attempts, otp_locked_at
         FROM orders
         WHERE id = $1
         FOR UPDATE`,
        [orderId],
      );
      const order = orderRes.rows[0];
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      }
      if (order.driver_id !== driver.id) {
        throw new AppError(403, 'FORBIDDEN', 'You can only complete orders assigned to you.');
      }

      if (order.status === 'DELIVERED') {
        await client.query('COMMIT');
        idempotent = true;
      } else {
        if (!canRoleTriggerTransition('DRIVER', order.status, 'DELIVERED')) {
          throw new InvalidOrderTransitionError(order.status, 'DELIVERED');
        }

        if (order.otp_failed_attempts >= MAX_OTP_ATTEMPTS || order.otp_locked_at !== null) {
          await client.query('ROLLBACK');
          throw new AppError(
            429,
            'OTP_LOCKED',
            'Too many incorrect OTP attempts. Delivery verification is locked; contact dispatch support.',
          );
        }

        const matches = await bcrypt.compare(input.otp.trim(), order.delivery_otp_hash);
        if (!matches) {
          const nextAttempts = order.otp_failed_attempts + 1;
          const isNowLocked = nextAttempts >= MAX_OTP_ATTEMPTS;
          await client.query(
            `UPDATE orders
             SET otp_failed_attempts = $2,
                 otp_locked_at = CASE WHEN $3 THEN NOW() ELSE otp_locked_at END,
                 updated_at = NOW()
             WHERE id = $1`,
            [orderId, nextAttempts, isNowLocked],
          );
          await client.query('COMMIT');

          const remaining = Math.max(0, MAX_OTP_ATTEMPTS - nextAttempts);
          throw new AppError(
            400,
            'INVALID_OTP',
            remaining > 0
              ? `Incorrect delivery OTP. ${remaining} ${remaining === 1 ? 'attempt' : 'attempts'} remaining.`
              : 'Incorrect delivery OTP. No attempts remaining — further attempts are locked.',
            { failedAttempts: nextAttempts, remainingAttempts: remaining },
          );
        }

        let evLat = input.lat ?? null;
        let evLng = input.lng ?? null;
        if (evLat === null || evLng === null) {
          const locRes = await client.query<{ lat: number; lng: number }>(
            `SELECT lat, lng FROM driver_locations WHERE driver_id = $1 LIMIT 1`,
            [driver.id],
          );
          if (locRes.rows[0]) {
            evLat = Number(locRes.rows[0].lat);
            evLng = Number(locRes.rows[0].lng);
          }
        }

        await client.query(
          `UPDATE orders
           SET status = 'DELIVERED',
               delivered_at = NOW(),
               updated_at = NOW()
           WHERE id = $1`,
          [orderId],
        );

        await client.query(
          `INSERT INTO order_events (
             order_id, actor_id, actor_role, from_status, to_status, note, lat, lng, location
           )
           VALUES (
             $1, $2, 'DRIVER', $3, 'DELIVERED', 'Delivered and verified with customer OTP', $4, $5,
             CASE WHEN $4::double precision IS NOT NULL AND $5::double precision IS NOT NULL
               THEN ST_SetSRID(ST_MakePoint($5::double precision, $4::double precision), 4326)
               ELSE NULL
             END
           )`,
          [orderId, driver.id, order.status, evLat, evLng],
        );

        await client.query('COMMIT');
      }
    } catch (err) {
      if (!(err instanceof AppError && (err.code === 'INVALID_OTP' || err.code === 'OTP_LOCKED'))) {
        await client.query('ROLLBACK');
      }
      throw err;
    } finally {
      client.release();
    }

    await OtpDisplayCache.del(orderId);
    const updated = await OrderRepo.findByIdForViewer(orderId, 'DRIVER', driver.id);
    if (!updated) {
      throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found.');
    }

    if (!idempotent) {
      emitOrderEvent(io, 'order:updated', updated);
    }
    return { order: updated, idempotent };
  },

  /**
   * Toggles a driver's online/offline availability.
   * Going offline is strictly blocked while the driver has an active order.
   */
  async setDriverAvailability(
    driver: UserPublic,
    isOnline: boolean,
    io?: SocketServer,
  ): Promise<{ isOnline: boolean }> {
    const client = await getDbPool().connect();
    try {
      await client.query('BEGIN');

      if (!isOnline) {
        const activeRes = await client.query<{ id: string }>(
          `SELECT id
           FROM orders
           WHERE driver_id = $1
             AND status = ANY($2::order_status[])
           FOR UPDATE`,
          [driver.id, ACTIVE_DRIVER_ORDER_STATUSES],
        );
        if (activeRes.rows.length > 0) {
          throw new AppError(
            409,
            'ACTIVE_ORDER_IN_PROGRESS',
            'Finish or decline your active delivery before going offline.',
          );
        }
      }

      await client.query(
        `UPDATE driver_locations
         SET is_online = $2, updated_at = NOW()
         WHERE driver_id = $1`,
        [driver.id, isOnline],
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    io?.to('admin:all').emit('driver:availability', {
      driverId: driver.id,
      isOnline,
      updatedAt: new Date().toISOString(),
    });

    return { isOnline };
  },
};
