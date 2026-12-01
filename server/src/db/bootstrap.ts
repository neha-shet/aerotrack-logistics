import bcrypt from 'bcryptjs';
import {
  formatDisplayName,
  isValidEmail,
  normalizeEmail,
  validatePasswordRules,
} from '@aerotrack/shared';
import { getDbPool } from './pool.ts';
import { runMigrations } from './migrate.ts';
import { BENGALURU_HUBS, SEED_DRIVERS, SEED_USERS } from './seedData.ts';
import { logger } from '../lib/logger.ts';

const BCRYPT_ROUNDS = 10;

export interface BootstrapReport {
  appliedMigrations: string[];
  hubsInserted: number;
  adminCreated: boolean;
  demoSeeded: boolean;
}

/**
 * Idempotent Render/production startup bootstrap:
 * 1. Runs SQL migrations (including CREATE EXTENSION IF NOT EXISTS postgis)
 * 2. Inserts Bengaluru hubs if missing
 * 3. Creates the initial ADMIN from ADMIN_EMAIL/ADMIN_PASSWORD only if no ADMIN exists
 * 4. Seeds demo drivers & customers only when ALLOW_DEMO_SEED=true and none exist yet
 */
export async function runStartupBootstrap(
  rawEnv: NodeJS.ProcessEnv = process.env,
): Promise<BootstrapReport> {
  const isProd = (rawEnv.NODE_ENV ?? 'development') === 'production';
  const allowDemoSeed = rawEnv.ALLOW_DEMO_SEED === 'true';

  const appliedMigrations = await runMigrations();
  logger.info(
    { appliedCount: appliedMigrations.length, appliedMigrations },
    `Bootstrap: migrations complete (${appliedMigrations.length} applied)`,
  );

  const pool = getDbPool();

  // 1. Hubs (idempotent, preserves any existing rows on second start)
  let hubsInserted = 0;
  for (const hub of BENGALURU_HUBS) {
    const res = await pool.query(
      `INSERT INTO hubs (id, code, name, locality, address, lat, lng, location, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, ST_SetSRID(ST_MakePoint($7, $6), 4326), TRUE)
       ON CONFLICT (code) DO NOTHING`,
      [hub.id, hub.code, hub.name, hub.locality, hub.address, hub.lat, hub.lng],
    );
    hubsInserted += res.rowCount ?? 0;
  }
  logger.info({ hubsInserted }, `Bootstrap: hubs checked (${hubsInserted} inserted)`);

  // 2. First Admin (only if no ADMIN exists)
  const adminCountRes = await pool.query<{ c: number }>(
    "SELECT COUNT(*)::int AS c FROM users WHERE role = 'ADMIN'",
  );
  const existingAdmins = adminCountRes.rows[0]?.c ?? 0;
  let adminCreated = false;

  if (existingAdmins === 0) {
    const adminEmail = (rawEnv.ADMIN_EMAIL ?? '').trim();
    const adminPassword = rawEnv.ADMIN_PASSWORD ?? '';
    const adminName = formatDisplayName(rawEnv.ADMIN_NAME ?? 'Operations Admin');

    if (!isValidEmail(adminEmail)) {
      throw new Error(
        'FATAL_BOOTSTRAP_ERROR: No admin user exists and ADMIN_EMAIL is missing or invalid.',
      );
    }
    const pwCheck = validatePasswordRules(adminPassword, 'ADMIN_PASSWORD', isProd ? 12 : 8);
    if (!pwCheck.valid) {
      throw new Error(
        `FATAL_BOOTSTRAP_ERROR: No admin user exists and ${pwCheck.error}`,
      );
    }

    const adminHash = await bcrypt.hash(adminPassword, BCRYPT_ROUNDS);
    await pool.query(
      `INSERT INTO users (
         role, full_name, email, phone, password_hash,
         must_change_password, is_active
       )
       VALUES ('ADMIN', $1, $2, NULL, $3, TRUE, TRUE)
       ON CONFLICT (email) DO NOTHING`,
      [adminName, normalizeEmail(adminEmail), adminHash],
    );
    adminCreated = true;
    logger.info({ email: normalizeEmail(adminEmail) }, 'Bootstrap: created initial admin account');
  } else {
    logger.info({ existingAdmins }, 'Bootstrap: admin already exists, skipped admin creation');
  }

  // 3. Optional demo drivers & customers (only when ALLOW_DEMO_SEED=true and none exist)
  let demoSeeded = false;
  if (!allowDemoSeed) {
    logger.info('Bootstrap: demo seed skipped (ALLOW_DEMO_SEED != true)');
  } else {
    const demoCountRes = await pool.query<{ c: number }>(
      "SELECT COUNT(*)::int AS c FROM users WHERE role IN ('DRIVER', 'CUSTOMER')",
    );
    const existingDemoUsers = demoCountRes.rows[0]?.c ?? 0;

    if (existingDemoUsers > 0) {
      logger.info(
        { existingDemoUsers },
        'Bootstrap: driver/customer accounts already exist, skipped demo seed',
      );
    } else {
      const drvPassword = rawEnv.DEMO_DRIVER_PASSWORD ?? '';
      const custPassword = rawEnv.DEMO_CUSTOMER_PASSWORD ?? '';
      if (isProd) {
        const drvCheck = validatePasswordRules(drvPassword, 'DEMO_DRIVER_PASSWORD', 10);
        const custCheck = validatePasswordRules(custPassword, 'DEMO_CUSTOMER_PASSWORD', 10);
        if (!drvCheck.valid || !custCheck.valid) {
          throw new Error(
            'FATAL_BOOTSTRAP_ERROR: ALLOW_DEMO_SEED=true in production requires DEMO_DRIVER_PASSWORD and DEMO_CUSTOMER_PASSWORD (min 10 chars, non-common).',
          );
        }
      }

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const drvHashCache = new Map<string, string>();
        for (const user of SEED_USERS) {
          if (user.role === 'ADMIN') continue;
          const plain =
            user.role === 'DRIVER'
              ? drvPassword || user.password
              : custPassword || user.password;
          let hash = drvHashCache.get(plain);
          if (!hash) {
            hash = await bcrypt.hash(plain, BCRYPT_ROUNDS);
            drvHashCache.set(plain, hash);
          }
          await client.query(
            `INSERT INTO users (
               id, role, full_name, email, phone, password_hash,
               must_change_password, is_active, vehicle_type, vehicle_number
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             ON CONFLICT (email) DO NOTHING`,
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

        for (const drv of SEED_DRIVERS) {
          if (!drv.startLocation) continue;
          const loc = drv.startLocation;
          await client.query(
            `INSERT INTO driver_locations (
               driver_id, is_online, lat, lng, location, speed_kmh, heading_deg, last_ping_at, updated_at
             )
             VALUES ($1, $2, $3, $4, ST_SetSRID(ST_MakePoint($4, $3), 4326), $5, $6, NOW(), NOW())
             ON CONFLICT (driver_id) DO NOTHING`,
            [drv.id, loc.isOnline, loc.lat, loc.lng, loc.speedKmh, loc.headingDeg],
          );
        }

        await client.query('COMMIT');
        demoSeeded = true;
        logger.info('Bootstrap: seeded demo drivers and customers');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
  }

  return {
    appliedMigrations,
    hubsInserted,
    adminCreated,
    demoSeeded,
  };
}
