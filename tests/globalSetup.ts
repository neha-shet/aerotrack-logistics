import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config();

const { Client } = pg;

function buildDbUrl(baseUrl: string, dbName: string): string {
  const url = new URL(baseUrl);
  url.pathname = `/${dbName}`;
  return url.toString();
}

export async function setup() {
  const baseUrl =
    process.env.DATABASE_URL || 'postgres://postgres:postgrespassword@localhost:5432/aerotrack';
  const adminUrl = buildDbUrl(baseUrl, 'postgres');
  const testDbUrl = buildDbUrl(baseUrl, 'aerotrack_test');

  const adminClient = new Client({ connectionString: adminUrl });
  await adminClient.connect();
  try {
    // Terminate any lingering connections to aerotrack_test or worker clones
    await adminClient.query(`
      SELECT pg_terminate_backend(pid)
      FROM pg_stat_activity
      WHERE datname LIKE 'aerotrack_test%' AND pid <> pg_backend_pid()
    `);

    for (let i = 1; i <= 6; i++) {
      await adminClient.query(`DROP DATABASE IF EXISTS aerotrack_test_w${i}`);
    }
    await adminClient.query('DROP DATABASE IF EXISTS aerotrack_test');
    await adminClient.query('CREATE DATABASE aerotrack_test');
  } finally {
    await adminClient.end();
  }

  // Enable extensions on aerotrack_test
  const testClient = new Client({ connectionString: testDbUrl });
  await testClient.connect();
  try {
    await testClient.query('CREATE EXTENSION IF NOT EXISTS postgis');
    await testClient.query('CREATE EXTENSION IF NOT EXISTS pgcrypto');
  } finally {
    await testClient.end();
  }

  // Migrate and seed aerotrack_test once as the clean template database
  process.env.DATABASE_URL = testDbUrl;
  process.env.NODE_ENV = 'test';

  const { closeDbPool } = await import('../server/src/db/pool.ts');
  const { seedDatabase } = await import('../server/src/db/seed.ts');
  const { getRedisClient, closeRedisClient } = await import('../server/src/lib/redis.ts');

  const redis = getRedisClient();
  try {
    await redis.connect();
    const staleTestKeys = await redis.keys('test_w*');
    if (staleTestKeys.length > 0) {
      await redis.del(staleTestKeys);
    }
  } catch {
    // Ignore if Redis is not running
  }

  await seedDatabase();
  await closeDbPool();
  await closeRedisClient();

  // Create fast template clones for parallel Vitest workers (poolId 2..6)
  const cloneClient = new Client({ connectionString: adminUrl });
  await cloneClient.connect();
  try {
    for (let i = 2; i <= 6; i++) {
      await cloneClient.query(`CREATE DATABASE aerotrack_test_w${i} TEMPLATE aerotrack_test`);
    }
  } finally {
    await cloneClient.end();
  }
}

export async function teardown() {
  const baseUrl =
    process.env.DATABASE_URL || 'postgres://postgres:postgrespassword@localhost:5432/aerotrack';
  const adminUrl = buildDbUrl(baseUrl, 'postgres');

  const adminClient = new Client({ connectionString: adminUrl });
  await adminClient.connect();
  try {
    await adminClient.query(`
      SELECT pg_terminate_backend(pid)
      FROM pg_stat_activity
      WHERE datname LIKE 'aerotrack_test_w%' AND pid <> pg_backend_pid()
    `);
    for (let i = 2; i <= 6; i++) {
      await adminClient.query(`DROP DATABASE IF EXISTS aerotrack_test_w${i}`);
    }
  } finally {
    await adminClient.end();
  }
}
