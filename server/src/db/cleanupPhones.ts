import { normalizeIndianPhone } from '@aerotrack/shared';
import { getDbPool, closeDbPool } from './pool.ts';
import { runMigrations } from './migrate.ts';

async function cleanupStoredPhones(): Promise<void> {
  await runMigrations();
  const pool = getDbPool();
  const res = await pool.query<{ id: string; phone: string | null }>(
    'SELECT id, phone FROM users',
  );

  let normalized = 0;
  let nulled = 0;
  let unchanged = 0;

  for (const row of res.rows) {
    if (row.phone === null) {
      unchanged += 1;
      continue;
    }
    const nextPhone = normalizeIndianPhone(row.phone);
    if (nextPhone === row.phone) {
      unchanged += 1;
      continue;
    }
    await pool.query('UPDATE users SET phone = $2, updated_at = NOW() WHERE id = $1', [
      row.id,
      nextPhone,
    ]);
    if (nextPhone === null) {
      nulled += 1;
    } else {
      normalized += 1;
    }
  }

  console.log(
    JSON.stringify({
      totalUsers: res.rows.length,
      normalized,
      nulled,
      unchanged,
      changed: normalized + nulled,
    }),
  );
}

cleanupStoredPhones()
  .catch((err) => {
    console.error('Phone cleanup failed:', err);
    process.exitCode = 1;
  })
  .finally(() => closeDbPool());
