import { getDbPool } from '../db/pool.ts';

export interface RefreshTokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  family_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
}

export const TokenRepo = {
  async insert(input: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
  }): Promise<RefreshTokenRow> {
    const res = await getDbPool().query<RefreshTokenRow>(
      `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
       VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, token_hash, family_id, expires_at, revoked_at, created_at`,
      [input.userId, input.tokenHash, input.familyId, input.expiresAt],
    );
    return res.rows[0]!;
  },

  async findByHash(tokenHash: string): Promise<RefreshTokenRow | null> {
    const res = await getDbPool().query<RefreshTokenRow>(
      `SELECT id, user_id, token_hash, family_id, expires_at, revoked_at, created_at
       FROM refresh_tokens
       WHERE token_hash = $1
       LIMIT 1`,
      [tokenHash],
    );
    return res.rows[0] ?? null;
  },

  async revokeById(id: string): Promise<void> {
    await getDbPool().query(
      `UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL`,
      [id],
    );
  },

  async revokeFamily(familyId: string): Promise<void> {
    await getDbPool().query(
      `UPDATE refresh_tokens SET revoked_at = NOW() WHERE family_id = $1 AND revoked_at IS NULL`,
      [familyId],
    );
  },

  async revokeAllForUser(userId: string): Promise<void> {
    await getDbPool().query(
      `UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );
  },
};
