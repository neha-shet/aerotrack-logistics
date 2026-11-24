import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, RefreshCw } from 'lucide-react';
import { formatIstDateTime } from '@aerotrack/shared';
import { apiFetch } from '../lib/api.ts';
import { CardSkeleton, ErrorState } from '../design-system/components.tsx';

interface InternalHealthResponse {
  status: 'healthy' | 'degraded';
  uptimeSeconds: number;
  timestamp: string;
  database: { ok: boolean; error?: string };
  redis: { ok: boolean; error?: string };
}

export function InternalHealthPage() {
  useEffect(() => {
    document.title = 'Internal system health — AeroTrack';
  }, []);

  const healthQuery = useQuery({
    queryKey: ['internal', 'health'],
    queryFn: () => apiFetch<InternalHealthResponse>('/api/v1/internal/health'),
  });

  const health = healthQuery.data;

  return (
    <main className="mobile-main" style={{ maxWidth: 760 }}>
      <div className="stack-lg">
        <div className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <Link
              to="/admin"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: '0.86rem',
                color: 'var(--color-ink-secondary)',
                marginBottom: 8,
              }}
            >
              <ArrowLeft size={15} strokeWidth={2} />
              <span>Back to admin console</span>
            </Link>
            <h1 className="page-title">Internal system health</h1>
            <p className="page-subtitle">Admin-only diagnostics for database and cache connectivity.</p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void healthQuery.refetch()}
          >
            <RefreshCw size={15} strokeWidth={2} />
            <span>Refresh</span>
          </button>
        </div>

        {healthQuery.isLoading && <CardSkeleton count={2} />}

        {healthQuery.isError && (
          <ErrorState
            title="Could not fetch health status"
            message={healthQuery.error instanceof Error ? healthQuery.error.message : undefined}
            onRetry={() => void healthQuery.refetch()}
          />
        )}

        {health && (
          <section className="card stack-md">
            <div className="meta-row">
              <span style={{ fontWeight: 600 }}>Overall status</span>
              <span
                className={`status-badge ${
                  health.status === 'healthy' ? 'status-badge-success' : 'status-badge-danger'
                }`}
              >
                <span className="status-dot" aria-hidden="true" />
                <span>{health.status === 'healthy' ? 'Healthy' : 'Degraded'}</span>
              </span>
            </div>

            <div className="meta-row">
              <span>PostgreSQL with PostGIS</span>
              <span
                className={`status-badge ${
                  health.database.ok ? 'status-badge-success' : 'status-badge-danger'
                }`}
              >
                {health.database.ok ? 'Connected' : health.database.error || 'Unavailable'}
              </span>
            </div>

            <div className="meta-row">
              <span>Redis</span>
              <span
                className={`status-badge ${
                  health.redis.ok ? 'status-badge-success' : 'status-badge-danger'
                }`}
              >
                {health.redis.ok ? 'Connected' : health.redis.error || 'Unavailable'}
              </span>
            </div>

            <div className="meta-row">
              <span>Server uptime</span>
              <span style={{ fontWeight: 500, color: 'var(--color-ink)' }}>
                {health.uptimeSeconds} seconds
              </span>
            </div>

            <div className="meta-row">
              <span>Checked at</span>
              <span>{formatIstDateTime(health.timestamp)}</span>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
