import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Search, ShieldCheck, Unlock } from 'lucide-react';
import {
  AUDIT_EVENT_TYPES,
  formatIstDateTime,
  type AuditEventType,
  type PaginatedAuditLogsResponse,
} from '@aerotrack/shared';
import { apiFetch, ApiClientError } from '../lib/api.ts';
import { EmptyState, ErrorState, TableSkeleton } from '../design-system/components.tsx';

const EVENT_TYPE_LABELS: Record<AuditEventType, string> = {
  LOGIN_SUCCESS: 'Signed in',
  LOGIN_FAILED: 'Failed sign-in',
  LOGIN_LOCKED: 'Account temporarily locked',
  LOGIN_LOCKOUT_CLEARED: 'Lockout cleared',
  LOGOUT: 'Signed out',
  TOKEN_REUSE_DETECTED: 'Session replay blocked',
  PASSWORD_CHANGED: 'Password updated',
  DRIVER_CREATED: 'Driver added',
  DRIVER_STATUS_CHANGED: 'Driver status updated',
  ORDER_ASSIGNED: 'Order assigned',
  ORDER_CANCELLED: 'Order cancelled',
  ORDER_FAILED: 'Delivery failed',
};

const RESULT_BADGE_CLASS: Record<'SUCCESS' | 'FAILURE' | 'BLOCKED', string> = {
  SUCCESS: 'status-badge-success',
  FAILURE: 'status-badge-warning',
  BLOCKED: 'status-badge-danger',
};

const RESULT_LABELS: Record<'SUCCESS' | 'FAILURE' | 'BLOCKED', string> = {
  SUCCESS: 'Success',
  FAILURE: 'Failed',
  BLOCKED: 'Blocked',
};

export function AdminActivityPage() {
  const queryClient = useQueryClient();
  const [userSearch, setUserSearch] = useState('');
  const [debouncedUser, setDebouncedUser] = useState('');
  const [eventTypeFilter, setEventTypeFilter] = useState<AuditEventType | 'ALL'>('ALL');
  const [page, setPage] = useState(1);
  const [clearInput, setClearInput] = useState('');
  const [clearStatus, setClearStatus] = useState<string | null>(null);

  const clearLockMutation = useMutation({
    mutationFn: (target: string) => {
      const isEmail = target.includes('@');
      return apiFetch<{ ok: boolean }>('/api/v1/admin/security/clear-lockout', {
        method: 'POST',
        body: JSON.stringify(isEmail ? { email: target } : { ip: target }),
      });
    },
    onSuccess: (_data, target) => {
      setClearStatus(`Cleared any active login lock for ${target}.`);
      setClearInput('');
      void queryClient.invalidateQueries({ queryKey: ['admin', 'audit-logs'] });
    },
    onError: (err) => {
      setClearStatus(
        err instanceof ApiClientError ? err.message : 'Unable to clear login lock right now.',
      );
    },
  });

  function handleClearLock(e: FormEvent) {
    e.preventDefault();
    const trimmed = clearInput.trim();
    if (!trimmed) return;
    setClearStatus(null);
    clearLockMutation.mutate(trimmed);
  }

  useEffect(() => {
    document.title = 'Activity — AeroTrack Admin';
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedUser(userSearch.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [userSearch]);

  const queryParams = new URLSearchParams();
  if (debouncedUser) queryParams.set('user', debouncedUser);
  if (eventTypeFilter !== 'ALL') queryParams.set('eventType', eventTypeFilter);
  queryParams.set('page', String(page));
  queryParams.set('pageSize', '15');

  const logsQuery = useQuery({
    queryKey: ['admin', 'audit-logs', debouncedUser, eventTypeFilter, page],
    queryFn: () =>
      apiFetch<PaginatedAuditLogsResponse>(`/api/v1/admin/audit-logs?${queryParams.toString()}`),
  });

  const logs = logsQuery.data?.logs ?? [];
  const total = logsQuery.data?.total ?? 0;
  const totalPages = logsQuery.data?.totalPages ?? 1;

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Activity</h1>
          <p className="page-subtitle">
            Security sign-ins, password updates, and administrative actions across Bengaluru.
          </p>
        </div>
        <form
          onSubmit={handleClearLock}
          style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
        >
          <input
            type="text"
            className="field-input"
            style={{ width: 230 }}
            aria-label="Email or IP to unlock"
            placeholder="Unlock email or IP…"
            value={clearInput}
            onChange={(e) => setClearInput(e.target.value)}
          />
          <button
            type="submit"
            className="btn btn-secondary btn-sm"
            disabled={!clearInput.trim() || clearLockMutation.isPending}
          >
            <Unlock size={15} strokeWidth={2} />
            <span>{clearLockMutation.isPending ? 'Clearing…' : 'Clear lock'}</span>
          </button>
        </form>
      </div>

      {clearStatus && (
        <div
          role="status"
          style={{
            padding: 'var(--space-3)',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--color-border)',
            background: 'var(--color-surface)',
            fontSize: '0.86rem',
            color: 'var(--color-ink)',
          }}
        >
          {clearStatus}
        </div>
      )}

      <section className="filter-bar" aria-label="Filter activity log">
        <div className="filter-field filter-field-search">
          <label htmlFor="activity-user-filter" className="field-label">
            Filter by user email or ID
          </label>
          <div style={{ position: 'relative' }}>
            <Search
              size={16}
              strokeWidth={2}
              color="var(--color-ink-muted)"
              style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)' }}
            />
            <input
              id="activity-user-filter"
              type="search"
              className="field-input"
              style={{ paddingLeft: 36 }}
              placeholder="e.g. admin@aerotrack.in"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="filter-field">
          <label htmlFor="activity-type-filter" className="field-label">
            Activity type
          </label>
          <select
            id="activity-type-filter"
            className="field-input"
            value={eventTypeFilter}
            onChange={(e) => {
              setEventTypeFilter(e.target.value as AuditEventType | 'ALL');
              setPage(1);
            }}
          >
            <option value="ALL">All activity types</option>
            {AUDIT_EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {EVENT_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </div>

        {(userSearch || eventTypeFilter !== 'ALL') && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setUserSearch('');
              setDebouncedUser('');
              setEventTypeFilter('ALL');
              setPage(1);
            }}
          >
            Clear filters
          </button>
        )}
      </section>

      {logsQuery.isLoading && <TableSkeleton rows={6} columns={5} />}

      {logsQuery.isError && (
        <ErrorState
          title="Could not load activity log"
          message={logsQuery.error instanceof Error ? logsQuery.error.message : undefined}
          onRetry={() => void logsQuery.refetch()}
        />
      )}

      {!logsQuery.isLoading && !logsQuery.isError && logs.length === 0 && (
        <EmptyState
          icon={<ShieldCheck size={20} strokeWidth={1.8} />}
          title="No matching activity"
          description="Sign-ins, password changes, and dispatch actions will appear here."
        />
      )}

      {!logsQuery.isLoading && !logsQuery.isError && logs.length > 0 && (
        <>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Result</th>
                  <th>Actor</th>
                  <th>IP &amp; device</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <div style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                        {EVENT_TYPE_LABELS[entry.eventType] ?? entry.eventType}
                      </div>
                      {entry.targetType && (
                        <div style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                          {entry.targetType === 'ORDER' && entry.metadata?.orderNumber
                            ? `Order ${String(entry.metadata.orderNumber)}`
                            : entry.targetType === 'USER' && entry.metadata?.driverEmail
                              ? String(entry.metadata.driverEmail)
                              : entry.targetType.toLowerCase()}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`status-badge ${RESULT_BADGE_CLASS[entry.result]}`}>
                        <span className="status-dot" aria-hidden="true" />
                        <span>{RESULT_LABELS[entry.result]}</span>
                      </span>
                    </td>
                    <td>
                      <div style={{ fontWeight: 500, color: 'var(--color-ink)' }}>
                        {entry.actorEmail ?? 'Unknown'}
                      </div>
                      {entry.actorRole && (
                        <div style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                          {entry.actorRole.charAt(0) + entry.actorRole.slice(1).toLowerCase()}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ fontSize: '0.84rem', color: 'var(--color-ink-secondary)' }}>
                        {entry.ipAddress ?? '—'}
                      </div>
                      {entry.userAgent && (
                        <div
                          style={{
                            fontSize: '0.76rem',
                            color: 'var(--color-ink-muted)',
                            maxWidth: 240,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                          title={entry.userAgent}
                        >
                          {entry.userAgent}
                        </div>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap', fontSize: '0.82rem', color: 'var(--color-ink-secondary)' }}>
                      {formatIstDateTime(entry.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pagination-bar">
            <span>
              Page {page} of {totalPages} ({total} {total === 1 ? 'event' : 'events'})
            </span>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={15} strokeWidth={2} />
                <span>Previous</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                <span>Next</span>
                <ChevronRight size={15} strokeWidth={2} />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
