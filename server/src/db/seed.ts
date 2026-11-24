import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { getDbPool, closeDbPool } from './pool.ts';
import { runMigrations } from './migrate.ts';
import { BENGALURU_HUBS, SEED_DRIVERS, SEED_ORDERS, SEED_USERS } from './seedData.ts';
import { OtpDisplayCache, closeRedisClient } from '../lib/redis.ts';

const __filename = fileURLToPath(import.meta.url);
const BCRYPT_ROUNDS = 10;

export async function seedDatabase(): Promise<void> {
  await runMigrations();
  const pool = getDbPool();
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // 1. Seed 8 Bengaluru Fulfilment Hubs
    for (const hub of BENGALURU_HUBS) {
      await client.query(
        `INSERT INTO hubs (id, code, name, locality, address, lat, lng, location, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, ST_SetSRID(ST_MakePoint($7, $6), 4326), TRUE)
         ON CONFLICT (code) DO UPDATE SET
           name = EXCLUDED.name,
           locality = EXCLUDED.locality,
           address = EXCLUDED.address,
           lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           location = EXCLUDED.location`,
        [hub.id, hub.code, hub.name, hub.locality, hub.address, hub.lat, hub.lng],
      );
    }

    // 2. Seed Users (1 Admin, 8 Drivers, 5 Customers) with bcrypt-hashed passwords
    const hashCache = new Map<string, string>();
    for (const user of SEED_USERS) {
      let hash = hashCache.get(user.password);
      if (!hash) {
        hash = await bcrypt.hash(user.password, BCRYPT_ROUNDS);
        hashCache.set(user.password, hash);
      }

      await client.query(
        `INSERT INTO users (
           id, role, full_name, email, phone, password_hash,
           must_change_password, is_active, vehicle_type, vehicle_number
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (email) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           phone = EXCLUDED.phone,
           vehicle_type = EXCLUDED.vehicle_type,
           vehicle_number = EXCLUDED.vehicle_number,
           is_active = EXCLUDED.is_active`,
        [
          user.id,
          user.role,
          user.fullName,
          user.email.toLowerCase(),
          user.phone,
          hash,
          user.mustChangePassword,
          user.isActive,
          user.vehicleType ?? null,
          user.vehicleNumber ?? null,
        ],
      );
    }

    // 3. Seed Driver Road-Verified Start Locations
    for (const drv of SEED_DRIVERS) {
      if (!drv.startLocation) continue;
      const loc = drv.startLocation;
      await client.query(
        `INSERT INTO driver_locations (
           driver_id, is_online, lat, lng, location, speed_kmh, heading_deg, last_ping_at, updated_at
         )
         VALUES ($1, $2, $3, $4, ST_SetSRID(ST_MakePoint($4, $3), 4326), $5, $6, NOW(), NOW())
         ON CONFLICT (driver_id) DO UPDATE SET
           is_online = EXCLUDED.is_online,
           lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           location = EXCLUDED.location,
           speed_kmh = EXCLUDED.speed_kmh,
           heading_deg = EXCLUDED.heading_deg,
           last_ping_at = NOW(),
           updated_at = NOW()`,
        [drv.id, loc.isOnline, loc.lat, loc.lng, loc.speedKmh, loc.headingDeg],
      );
    }

    // 4. Seed Bengaluru Orders & Order Lifecycle Events
    const nowMs = Date.now();
    for (const ord of SEED_ORDERS) {
      const otpHash = await bcrypt.hash(ord.deliveryOtp, BCRYPT_ROUNDS);
      const createdAt = new Date(nowMs - ord.createdMinutesAgo * 60_000);
      const findEventTime = (status: string) => {
        const ev = ord.events.find((e) => e.toStatus === status);
        return ev ? new Date(nowMs - ev.minutesAgo * 60_000) : null;
      };

      const insertRes = await client.query<{ id: string }>(
        `INSERT INTO orders (
           id, order_number, customer_id, driver_id, hub_id,
           status, package_type, notes,
           pickup_address, pickup_lat, pickup_lng, pickup_geom,
           drop_address, drop_lat, drop_lng, drop_geom,
           distance_km, estimated_duration_min, price_inr, driver_payout_inr,
           delivery_otp_hash, cancel_reason,
           created_at, updated_at, assigned_at, accepted_at, arrived_at_pickup_at,
           picked_up_at, in_transit_at, delivered_at, cancelled_at
         )
         VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8,
           $9, $10, $11, ST_SetSRID(ST_MakePoint($11, $10), 4326),
           $12, $13, $14, ST_SetSRID(ST_MakePoint($14, $13), 4326),
           $15, $16, $17, $18,
           $19, $20,
           $21, NOW(), $22, $23, $24,
           $25, $26, $27, $28
         )
         ON CONFLICT (order_number) DO NOTHING
         RETURNING id`,
        [
          ord.id,
          ord.orderNumber,
          ord.customerId,
          ord.driverId,
          ord.hubId,
          ord.status,
          ord.packageType,
          ord.notes,
          ord.pickupAddress,
          ord.pickupLat,
          ord.pickupLng,
          ord.dropAddress,
          ord.dropLat,
          ord.dropLng,
          ord.distanceKm,
          ord.estimatedDurationMin,
          ord.priceInr,
          ord.driverPayoutInr,
          otpHash,
          ord.cancelReason,
          createdAt,
          findEventTime('ASSIGNED'),
          findEventTime('ACCEPTED'),
          findEventTime('ARRIVED_AT_PICKUP'),
          findEventTime('PICKED_UP'),
          findEventTime('IN_TRANSIT'),
          findEventTime('DELIVERED'),
          findEventTime('CANCELLED'),
        ],
      );

      // Populate ephemeral customer-only OTP display cache for active seeded orders (never stored plaintext in Postgres)
      if (ord.status !== 'DELIVERED' && ord.status !== 'CANCELLED' && ord.status !== 'FAILED') {
        await OtpDisplayCache.set(ord.id, ord.deliveryOtp);
      }

      // Insert timeline events only if order was newly seeded
      if (insertRes.rowCount && insertRes.rowCount > 0) {
        for (const ev of ord.events) {
          const evTime = new Date(nowMs - ev.minutesAgo * 60_000);
          await client.query(
            `INSERT INTO order_events (order_id, actor_id, actor_role, from_status, to_status, note, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [ord.id, ev.actorId, ev.actorRole, ev.fromStatus, ev.toStatus, ev.note, evTime],
          );
        }
      }
    }

    await client.query('COMMIT');
    console.log(
      `Bengaluru seed complete: ${BENGALURU_HUBS.length} hubs, 1 admin, ${SEED_DRIVERS.length} drivers, 5 customers, ${SEED_ORDERS.length} orders.`,
    );
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  seedDatabase()
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exitCode = 1;
    })
    .finally(async () => {
      await closeRedisClient();
      await closeDbPool();
    });
}
