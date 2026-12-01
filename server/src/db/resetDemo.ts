import { getDbPool, closeDbPool } from './pool.ts';
import { seedDatabase } from './seed.ts';
import { closeRedisClient, getRedisClient } from '../lib/redis.ts';

async function resetDemo(): Promise<void> {
  const isProd = process.env.NODE_ENV === 'production';
  const allowDemoSeed = process.env.ALLOW_DEMO_SEED === 'true';

  if (isProd && !allowDemoSeed) {
    throw new Error(
      'Refusing to reset demo data in NODE_ENV=production unless ALLOW_DEMO_SEED=true is explicitly set.',
    );
  }

  if (isProd) {
    const required = ['ADMIN_EMAIL', 'ADMIN_PASSWORD', 'DEMO_DRIVER_PASSWORD', 'DEMO_CUSTOMER_PASSWORD'];
    const missing = required.filter((k) => !process.env[k]?.trim());
    if (missing.length > 0) {
      throw new Error(
        `Refusing to truncate database in production without required env vars: ${missing.join(', ')}`,
      );
    }
  }

  const pool = getDbPool();
  await pool.query(
    `TRUNCATE TABLE
       location_history,
       order_events,
       orders,
       driver_locations,
       refresh_tokens,
       users,
       hubs
     RESTART IDENTITY CASCADE`,
  );
  await pool.query(`ALTER SEQUENCE IF EXISTS order_number_seq RESTART WITH 1050`);

  const redis = getRedisClient();
  try {
    if (redis.status === 'wait') {
      await redis.connect();
    }
    const keys = await redis.keys('*');
    if (keys.length > 0) {
      await redis.del(keys);
    }
  } catch {
    // Ignore if Redis is unreachable during reset
  }

  await seedDatabase();
  console.log('Demo database and Redis cache reset cleanly.');
}

resetDemo()
  .catch((err) => {
    console.error('Demo reset failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDbPool();
    await closeRedisClient();
  });
