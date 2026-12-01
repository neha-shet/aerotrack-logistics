import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ACTIVE_DRIVER_ORDER_STATUSES,
  BENGALURU_HUBS,
  BENGALURU_LOCALITIES,
  calculateDeliveryPricing,
  canCancelOrder,
  canRoleTriggerTransition,
  formatDisplayName,
  formatIstTime,
  InvalidOrderTransitionError,
  isValidEmail,
  isValidIndianPhone,
  isWithinBengaluru,
  normalizeIndianPhone,
  validateOrderTransition,
  validatePasswordRules,
} from '@aerotrack/shared';
import { RoutingService } from '../server/src/services/routing.service.ts';
import { runMigrations } from '../server/src/db/migrate.ts';
import { seedDatabase } from '../server/src/db/seed.ts';
import { closeDbPool, getDbPool } from '../server/src/db/pool.ts';
import {
  SEED_ADMIN,
  SEED_CUSTOMERS,
  SEED_DRIVERS,
  SEED_ORDERS,
  SEED_USERS,
} from '../server/src/db/seedData.ts';

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');

describe('Phase 1: Cleanup, State Machine, Bengaluru Seed & Real PostGIS Migration', () => {
  afterAll(async () => {
    await closeDbPool();
  });

  it('removes legacy monolith, demo UI, and SF init.sql while keeping backups', () => {
    for (const rel of ['server.js', 'init.sql', 'public/index.html', 'public/app.js', 'public/styles.css']) {
      expect(fs.existsSync(path.join(ROOT, rel))).toBe(false);
    }
    expect(fs.existsSync(path.join(ROOT, 'backups'))).toBe(true);
  });

  it('enforces order state machine transitions and forbids cancel after pickup', () => {
    const happyPath = [
      'PLACED',
      'ASSIGNED',
      'ACCEPTED',
      'ARRIVED_AT_PICKUP',
      'PICKED_UP',
      'IN_TRANSIT',
      'DELIVERED',
    ] as const;

    for (let i = 0; i < happyPath.length - 1; i++) {
      expect(() => validateOrderTransition(happyPath[i]!, happyPath[i + 1]!)).not.toThrow();
    }

    expect(canCancelOrder('PLACED')).toBe(true);
    expect(canCancelOrder('ARRIVED_AT_PICKUP')).toBe(true);
    expect(canCancelOrder('PICKED_UP')).toBe(false);
    expect(canCancelOrder('IN_TRANSIT')).toBe(false);

    expect(() => validateOrderTransition('PICKED_UP', 'CANCELLED')).toThrow(
      InvalidOrderTransitionError,
    );
    expect(() => validateOrderTransition('PLACED', 'DELIVERED')).toThrow(
      InvalidOrderTransitionError,
    );

    expect(canRoleTriggerTransition('CUSTOMER', 'PLACED', 'CANCELLED')).toBe(true);
    expect(canRoleTriggerTransition('CUSTOMER', 'PLACED', 'ASSIGNED')).toBe(false);
    expect(canRoleTriggerTransition('DRIVER', 'ASSIGNED', 'ACCEPTED')).toBe(true);
    expect(canRoleTriggerTransition('DRIVER', 'ASSIGNED', 'PLACED')).toBe(true);
    expect(canRoleTriggerTransition('ADMIN', 'PLACED', 'ASSIGNED')).toBe(true);
  });

  it('covers all 8 Bengaluru hubs and 12 core localities inside Bengaluru bounds', () => {
    expect(BENGALURU_HUBS).toHaveLength(8);
    const requiredLocalities = [
      'Indiranagar',
      'Koramangala',
      'HSR Layout',
      'Whitefield',
      'Electronic City',
      'Hebbal',
      'Jayanagar',
      'MG Road',
      'Malleshwaram',
      'BTM Layout',
      'Marathahalli',
      'Yelahanka',
    ];
    const present = new Set(BENGALURU_LOCALITIES.map((l) => l.locality));
    for (const loc of requiredLocalities) {
      expect(present.has(loc)).toBe(true);
    }
    for (const place of BENGALURU_LOCALITIES) {
      expect(isWithinBengaluru(place.lat, place.lng)).toBe(true);
    }
  });

  it('seeds 1 admin, 8 drivers, 5 customers and Bengaluru-only orders with valid timelines', () => {
    expect(SEED_ADMIN.role).toBe('ADMIN');
    expect(SEED_DRIVERS).toHaveLength(8);
    expect(SEED_CUSTOMERS).toHaveLength(5);
    expect(SEED_USERS).toHaveLength(14);

    const serialized = JSON.stringify(SEED_ORDERS);
    for (const forbidden of ['SoMa', 'Embarcadero', 'Civic Center', 'Castro', 'ORD-8291', 'CA-']) {
      expect(serialized).not.toContain(forbidden);
    }

    const activeDrivers = new Set<string>();
    for (const ord of SEED_ORDERS) {
      expect(isWithinBengaluru(ord.pickupLat, ord.pickupLng)).toBe(true);
      expect(isWithinBengaluru(ord.dropLat, ord.dropLng)).toBe(true);
      expect(ord.deliveryOtp).toMatch(/^\d{4}$/);

      if (ord.driverId && ACTIVE_DRIVER_ORDER_STATUSES.includes(ord.status)) {
        expect(activeDrivers.has(ord.driverId)).toBe(false);
        activeDrivers.add(ord.driverId);
      }

      ord.events.forEach((ev, idx) => {
        if (ev.fromStatus !== null) {
          validateOrderTransition(ev.fromStatus, ev.toStatus);
        }
        if (idx === ord.events.length - 1) {
          expect(ev.toStatus).toBe(ord.status);
        }
      });
    }

    const { priceInr, driverPayoutInr } = calculateDeliveryPricing(8, 'PARCEL');
    expect(priceInr).toBeGreaterThan(100);
    expect(driverPayoutInr).toBeGreaterThan(0);
    expect(formatIstTime('2026-11-17T10:30:00Z')).toContain('4:00');
  });

  it('runs SQL migrations and Bengaluru seed against a real PostgreSQL/PostGIS database and enforces DB constraints', async () => {
    // 1. Run idempotent migrations + seed against live Postgres/PostGIS
    await runMigrations();
    await seedDatabase();

    const pool = getDbPool();

    // 2. Verify PostGIS extension is active
    const postgisRes = await pool.query<{ v: string }>('SELECT PostGIS_Version() AS v');
    expect(postgisRes.rows[0]?.v).toBeTruthy();

    // 3. Verify all core tables exist and have real seeded rows
    const counts = await Promise.all([
      pool.query<{ c: string }>('SELECT COUNT(*) AS c FROM hubs'),
      pool.query<{ c: string }>('SELECT COUNT(*) AS c FROM users'),
      pool.query<{ c: string }>('SELECT COUNT(*) AS c FROM driver_locations'),
      pool.query<{ c: string }>('SELECT COUNT(*) AS c FROM orders'),
      pool.query<{ c: string }>('SELECT COUNT(*) AS c FROM order_events'),
    ]);
    expect(Number(counts[0].rows[0]?.c)).toBeGreaterThanOrEqual(8);
    expect(Number(counts[1].rows[0]?.c)).toBeGreaterThanOrEqual(14);
    expect(Number(counts[2].rows[0]?.c)).toBeGreaterThanOrEqual(8);
    expect(Number(counts[3].rows[0]?.c)).toBeGreaterThanOrEqual(8);
    expect(Number(counts[4].rows[0]?.c)).toBeGreaterThanOrEqual(20);

    // 4. Verify DB CHECK constraint rejects San Francisco coordinates
    const sfInsert = pool.query(
      `INSERT INTO hubs (code, name, locality, address, lat, lng, location)
       VALUES ('SF-TEST', 'Invalid SF Hub', 'SoMa', '750 Howard St', 37.7749, -122.4194, ST_SetSRID(ST_MakePoint(-122.4194, 37.7749), 4326))`,
    );
    await expect(sfInsert).rejects.toThrow(/check constraint/i);

    // 5. Verify partial unique index prevents assigning a 2nd active order to a busy driver (Arjun Rao)
    const busyDriver = SEED_DRIVERS[0]!;
    const customer = SEED_CUSTOMERS[0]!;
    const hub = BENGALURU_HUBS[0]!;
    const dupActiveInsert = pool.query(
      `INSERT INTO orders (
         order_number, customer_id, driver_id, hub_id, status, package_type,
         pickup_address, pickup_lat, pickup_lng, pickup_geom,
         drop_address, drop_lat, drop_lng, drop_geom,
         price_inr, driver_payout_inr, delivery_otp_hash
       ) VALUES (
         'AT-TEST-DUP-ACTIVE', $1, $2, $3, 'ASSIGNED', 'PARCEL',
         $4, $5, $6, ST_SetSRID(ST_MakePoint($6, $5), 4326),
         $4, $5, $6, ST_SetSRID(ST_MakePoint($6, $5), 4326),
         100, 75, 'hash'
       )`,
      [customer.id, busyDriver.id, hub.id, hub.address, hub.lat, hub.lng],
    );
    await expect(dupActiveInsert).rejects.toThrow(/idx_orders_one_active_per_driver|unique/i);
  });

  it('validates and normalizes Indian phone numbers, emails, and passwords', () => {
    expect(isValidIndianPhone('9845012345')).toBe(true);
    expect(normalizeIndianPhone('9845012345')).toBe('+91 98450 12345');
    expect(normalizeIndianPhone('+91 98450-12345')).toBe('+91 98450 12345');
    expect(normalizeIndianPhone('6123456789')).toBe('+91 61234 56789');

    // Rejects junk: 14-digit numbers, starting 0-5, short numbers, letters
    expect(isValidIndianPhone('12345678901234')).toBe(false);
    expect(isValidIndianPhone('+91 98450123456789')).toBe(false);
    expect(isValidIndianPhone('5845012345')).toBe(false);
    expect(isValidIndianPhone('09845012345')).toBe(false);
    expect(isValidIndianPhone('98450123')).toBe(false);
    expect(isValidIndianPhone('98450abcde')).toBe(false);

    expect(isValidEmail('Ananya@Example.IN')).toBe(true);
    expect(isValidEmail('invalid-email')).toBe(false);

    expect(validatePasswordRules('short').valid).toBe(false);
    expect(validatePasswordRules('StrongPass123').valid).toBe(true);
  });

  it('formats display names preserving initials, particles, Mc prefixes, hyphenated and valid names', () => {
    expect(formatDisplayName('chethan')).toBe('Chethan');
    expect(formatDisplayName('Neha J Shet')).toBe('Neha J Shet');
    expect(formatDisplayName('neha j shet')).toBe('Neha J Shet');
    expect(formatDisplayName('Kritika S Poojari')).toBe('Kritika S Poojari');
    expect(formatDisplayName('Abhishek K C')).toBe('Abhishek K C');
    expect(formatDisplayName('abhishek k c')).toBe('Abhishek K C');
    expect(formatDisplayName('McDonald')).toBe('McDonald');
    expect(formatDisplayName('mcdonald')).toBe('McDonald');
    expect(formatDisplayName('Mc')).toBe('Mc');
    expect(formatDisplayName('Maria de Silva')).toBe('Maria de Silva');
    expect(formatDisplayName('maria de silva')).toBe('Maria de Silva');
    expect(formatDisplayName('jean-luc')).toBe('Jean-Luc');
    expect(formatDisplayName('Mary-Jane')).toBe('Mary-Jane');
  });

  it('never draws or caches a straight-line fallback when OSRM fails', async () => {
    const origFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response('OSRM Unavailable', { status: 503 });
    }) as typeof fetch;

    try {
      await expect(
        RoutingService.estimateRoute({
          pickupLat: 12.9784,
          pickupLng: 77.6408,
          dropLat: 12.9352,
          dropLng: 77.6245,
          packageType: 'PARCEL',
        }),
      ).rejects.toMatchObject({
        statusCode: 503,
        code: 'ROUTE_UNAVAILABLE',
        message: 'Route unavailable, retrying',
      });
      expect(calls).toBe(3); // Retried with backoff

      const leg = await RoutingService.estimateRemainingLeg({
        fromLat: 12.9784,
        fromLng: 77.6408,
        toLat: 12.9352,
        toLng: 77.6245,
      });
      expect(leg).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
