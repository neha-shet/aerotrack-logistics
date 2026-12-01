import dotenv from 'dotenv';

dotenv.config();

const baseUrl =
  process.env.DATABASE_URL || 'postgres://postgres:postgrespassword@localhost:5432/aerotrack';
const poolId = Number(process.env.VITEST_POOL_ID || '1');
const dbName = poolId > 1 && poolId <= 6 ? `aerotrack_test_w${poolId}` : 'aerotrack_test';

const url = new URL(baseUrl);
url.pathname = `/${dbName}`;
process.env.DATABASE_URL = url.toString();
process.env.REDIS_KEY_PREFIX = `test_w${poolId}:`;
process.env.NODE_ENV = 'test';
