import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Award, BarChart3, CheckCircle2, Clock, IndianRupee, Truck } from 'lucide-react';
import { formatDisplayName, type AdminAnalyticsResponse } from '@aerotrack/shared';
import { apiFetch } from '../lib/api.ts';
import { CardSkeleton, EmptyState, ErrorState, formatInr } from '../design-system/components.tsx';

export function AdminAnalyticsPage() {
  useEffect(() => {
    document.title = 'Analytics — AeroTrack Admin';
  }, []);

  const analyticsQuery = useQuery({
    queryKey: ['admin', 'analytics'],
    queryFn: () => apiFetch<AdminAnalyticsResponse>('/api/v1/admin/analytics'),
  });

  const data = analyticsQuery.data;
  const maxDayTotal = data
    ? Math.max(1, ...data.deliveriesByDay.map((d) => d.delivered + d.failed))
    : 1;
  const hasAnyDeliveries = Boolean(
    data && data.deliveriesByDay.some((d) => d.delivered > 0 || d.failed > 0),
  );

  return (
    <div className="stack-lg">
      <div className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="page-title">Analytics</h1>
          <p className="page-subtitle">
            Last 7 days of Bengaluru delivery volume, turnaround time, and top partners.
          </p>
        </div>
      </div>

      {analyticsQuery.isLoading && <CardSkeleton count={3} />}

      {analyticsQuery.isError && (
        <ErrorState
          title="Could not load analytics"
          message={analyticsQuery.error instanceof Error ? analyticsQuery.error.message : undefined}
          onRetry={() => void analyticsQuery.refetch()}
        />
      )}

      {!analyticsQuery.isLoading && !analyticsQuery.isError && data && data.totalOrders === 0 && (
        <EmptyState
          icon={<BarChart3 size={20} strokeWidth={1.8} />}
          title="No delivery data yet"
          description="Charts and partner rankings will appear once Bengaluru deliveries are placed and completed."
        />
      )}

      {!analyticsQuery.isLoading && !analyticsQuery.isError && data && data.totalOrders > 0 && (
        <>
          <section className="kpi-grid-5" aria-label="Delivery performance metrics">
            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>Delivered orders</span>
                <CheckCircle2 size={17} strokeWidth={1.9} color="var(--color-success)" />
              </div>
              <div className="metric-value">{data.deliveredCount}</div>
              <div className="metric-sub">
                {data.totalOrders} total · {data.failedCount} failed
              </div>
            </div>

            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>Average delivery time</span>
                <Clock size={17} strokeWidth={1.9} color="var(--color-primary)" />
              </div>
              <div className="metric-value">
                {data.avgDeliveryMin !== null ? `${data.avgDeliveryMin} min` : '—'}
              </div>
              <div className="metric-sub">Pickup to door</div>
            </div>

            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>On-time rate</span>
                <Truck size={17} strokeWidth={1.9} color="var(--color-success)" />
              </div>
              <div className="metric-value">
                {data.onTimePercent !== null ? `${data.onTimePercent}%` : '—'}
              </div>
              <div className="metric-sub">Within estimated window</div>
            </div>

            <div className="card" style={{ padding: 'var(--space-4)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span className="metric-label" style={{ margin: 0 }}>Completed value</span>
                <IndianRupee size={17} strokeWidth={1.9} color="var(--color-primary)" />
              </div>
              <div className="metric-value">{formatInr(data.totalRevenueInr)}</div>
              <div className="metric-sub">{data.totalDistanceKm.toFixed(1)} km total</div>
            </div>
          </section>

          <div className="admin-overview-split">
            <section className="card stack-md" aria-labelledby="daily-chart-heading">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <h2 id="daily-chart-heading" className="section-heading" style={{ margin: 0 }}>
                  Deliveries per day (last 7 days)
                </h2>
                <div style={{ display: 'flex', gap: 12, fontSize: '0.78rem', color: 'var(--color-ink-secondary)' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span className="map-legend-dot" style={{ background: 'var(--color-primary)' }} />
                    <span>Delivered</span>
                  </span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <span className="map-legend-dot" style={{ background: 'var(--color-danger)' }} />
                    <span>Failed</span>
                  </span>
                </div>
              </div>

              {!hasAnyDeliveries ? (
                <EmptyState
                  icon={<BarChart3 size={20} strokeWidth={1.8} />}
                  title="No completed deliveries in the last 7 days"
                  description="Daily bars will populate automatically as orders finish."
                />
              ) : (
                <div style={{ width: '100%', overflowX: 'auto' }}>
                  <svg
                    viewBox="0 0 560 220"
                    style={{ width: '100%', height: 220, display: 'block' }}
                    role="img"
                    aria-label="Bar chart of deliveries per day over the last 7 days"
                  >
                    <line x1="24" y1="175" x2="540" y2="175" stroke="#e2e8f0" strokeWidth="1.5" />
                    {data.deliveriesByDay.map((day, idx) => {
                      const slotWidth = 500 / 7;
                      const xCenter = 32 + idx * slotWidth + slotWidth / 2;
                      const barWidth = 32;
                      const totalForDay = day.delivered + day.failed;
                      const maxBarHeight = 132;
                      const deliveredH = Math.round((day.delivered / maxDayTotal) * maxBarHeight);
                      const failedH = Math.round((day.failed / maxDayTotal) * maxBarHeight);
                      const deliveredY = 175 - deliveredH;
                      const failedY = deliveredY - failedH;

                      return (
                        <g key={day.day}>
                          <title>
                            {day.label}: {day.delivered} delivered, {day.failed} failed
                          </title>
                          {day.delivered > 0 && (
                            <rect
                              x={xCenter - barWidth / 2}
                              y={deliveredY}
                              width={barWidth}
                              height={Math.max(4, deliveredH)}
                              rx={4}
                              fill="#1d4ed8"
                            />
                          )}
                          {day.failed > 0 && (
                            <rect
                              x={xCenter - barWidth / 2}
                              y={failedY}
                              width={barWidth}
                              height={Math.max(4, failedH)}
                              rx={4}
                              fill="#b91c1c"
                            />
                          )}
                          {totalForDay > 0 && (
                            <text
                              x={xCenter}
                              y={Math.min(deliveredY, failedY) - 6}
                              textAnchor="middle"
                              fontSize="11"
                              fontWeight="600"
                              fill="#0f172a"
                            >
                              {totalForDay}
                            </text>
                          )}
                          <text
                            x={xCenter}
                            y="198"
                            textAnchor="middle"
                            fontSize="11"
                            fill="#475569"
                          >
                            {day.label}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )}
            </section>

            <section className="card stack-md" aria-labelledby="top-drivers-heading">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 id="top-drivers-heading" className="section-heading" style={{ margin: 0 }}>
                  Top drivers
                </h2>
                <Award size={18} strokeWidth={1.9} color="var(--color-primary)" aria-hidden="true" />
              </div>

              {data.topDrivers.length === 0 ? (
                <EmptyState
                  icon={<Truck size={20} strokeWidth={1.8} />}
                  title="No completed driver trips yet"
                  description="Partners will be ranked here once they complete deliveries."
                />
              ) : (
                <div className="table-wrap" style={{ boxShadow: 'none' }}>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Driver</th>
                        <th>Completed</th>
                        <th>Avg time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.topDrivers.map((drv) => (
                        <tr key={drv.driverId}>
                          <td>
                            <div style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                              {formatDisplayName(drv.fullName)}
                            </div>
                            {drv.vehicleNumber && (
                              <div style={{ fontSize: '0.78rem', color: 'var(--color-ink-muted)' }}>
                                {drv.vehicleNumber}
                              </div>
                            )}
                          </td>
                          <td style={{ fontWeight: 600 }}>{drv.completedCount}</td>
                          <td style={{ color: 'var(--color-ink-secondary)' }}>
                            {drv.avgDeliveryMin !== null ? `${drv.avgDeliveryMin} min` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          <section className="card" aria-labelledby="analytics-definitions-heading" style={{ padding: 'var(--space-4)' }}>
            <h2 id="analytics-definitions-heading" className="section-heading" style={{ fontSize: '0.92rem', marginBottom: 6 }}>
              Metric definitions
            </h2>
            <p style={{ margin: 0, fontSize: '0.84rem', color: 'var(--color-ink-secondary)', lineHeight: 1.6 }}>
              <strong>Delivered orders</strong> counts orders in Delivered status.{' '}
              <strong>Average delivery time</strong> measures minutes from pickup to door for completed trips.{' '}
              <strong>On-time rate</strong> is the share of Delivered orders finished within the estimated route duration plus a 10-minute Bengaluru traffic buffer.{' '}
              <strong>Last 7 days</strong> groups Delivered and Failed orders by IST calendar date.{' '}
              <strong>Top drivers</strong> ranks partners by completed deliveries, then fastest average trip time.
            </p>
          </section>
        </>
      )}
    </div>
  );
}
