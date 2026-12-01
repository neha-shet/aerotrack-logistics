import type { Request } from 'express';
import type {
  AuditEventType,
  AuditLogEntry,
  PaginatedAuditLogsResponse,
  Role,
} from '@aerotrack/shared';
import { getDbPool } from '../db/pool.ts';

const FORBIDDEN_METADATA_KEY_RE = /password|token|otp|secret|hash|cookie|authorization/i;

function sanitizeMetadata(meta?: Record<string, unknown>): Record<string, unknown> {
  if (!meta) return {};
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (FORBIDDEN_METADATA_KEY_RE.test(k)) continue;
    clean[k] = v;
  }
  return clean;
}

export function extractRequestContext(req?: Request): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  if (!req) return { ipAddress: null, userAgent: null };
  const ipAddress = req.ip || req.socket?.remoteAddress || null;
  const uaHeader = req.headers['user-agent'];
  const userAgent = typeof uaHeader === 'string' ? uaHeader.slice(0, 500) : null;
  return { ipAddress, userAgent };
}

interface AuditLogRow {
  id: string;
  event_type: AuditEventType;
  actor_id: string | null;
  actor_email: string | null;
  actor_role: Role | null;
  target_type: string | null;
  target_id: string | null;
  result: 'SUCCESS' | 'FAILURE' | 'BLOCKED';
  ip_address: string | null;
  user_agent: string | null;
  metadata: Record<string, unknown> | null;
  created_at: Date;
}

function mapAuditRow(row: AuditLogRow): AuditLogEntry {
  return {
    id: row.id,
    eventType: row.event_type,
    actorId: row.actor_id,
    actorEmail: row.actor_email,
    actorRole: row.actor_role,
    targetType: row.target_type,
    targetId: row.target_id,
    result: row.result,
    ipAddress: row.ip_address,
    userAgent: row.user_agent,
    metadata: row.metadata ?? {},
    createdAt: row.created_at.toISOString(),
  };
}

export const AuditService = {
  async record(input: {
    eventType: AuditEventType;
    actorId?: string | null;
    actorEmail?: string | null;
    actorRole?: Role | null;
    targetType?: string | null;
    targetId?: string | null;
    result: 'SUCCESS' | 'FAILURE' | 'BLOCKED';
    ipAddress?: string | null;
    userAgent?: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    try {
      const pool = getDbPool();
      const safeMeta = sanitizeMetadata(input.metadata);
      await pool.query(
        `INSERT INTO audit_logs (
           event_type, actor_id, actor_email, actor_role,
           target_type, target_id, result, ip_address, user_agent, metadata
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)`,
        [
          input.eventType,
          input.actorId ?? null,
          input.actorEmail ? input.actorEmail.toLowerCase() : null,
          input.actorRole ?? null,
          input.targetType ?? null,
          input.targetId ?? null,
          input.result,
          input.ipAddress ?? null,
          input.userAgent ?? null,
          JSON.stringify(safeMeta),
        ],
      );
    } catch {
      // Never crash primary request flow if audit insertion fails transiently
    }
  },

  async listPaginated(filters: {
    user?: string;
    eventType?: AuditEventType | 'ALL';
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedAuditLogsResponse> {
    const pool = getDbPool();
    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 20));
    const offset = (page - 1) * pageSize;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.eventType && filters.eventType !== 'ALL') {
      params.push(filters.eventType);
      conditions.push(`event_type = $${params.length}`);
    }

    if (filters.user && filters.user.trim().length > 0) {
      params.push(`%${filters.user.trim().toLowerCase()}%`);
      conditions.push(
        `(LOWER(COALESCE(actor_email, '')) LIKE $${params.length} OR CAST(actor_id AS TEXT) = $${params.length})`,
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countRes = await pool.query<{ c: string }>(
      `SELECT COUNT(*) AS c FROM audit_logs ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.c ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    const dataParams = [...params, pageSize, offset];
    const rowsRes = await pool.query<AuditLogRow>(
      `SELECT id, event_type, actor_id, actor_email, actor_role,
              target_type, target_id, result, ip_address, user_agent,
              metadata, created_at
       FROM audit_logs
       ${whereClause}
       ORDER BY created_at DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );

    return {
      logs: rowsRes.rows.map(mapAuditRow),
      total,
      page,
      pageSize,
      totalPages,
    };
  },

  async pruneOlderThan(retentionDays = 90): Promise<number> {
    const pool = getDbPool();
    const safeDays = Math.max(1, Math.floor(retentionDays));
    const res = await pool.query(
      `DELETE FROM audit_logs WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')`,
      [safeDays],
    );
    return res.rowCount ?? 0;
  },
};
