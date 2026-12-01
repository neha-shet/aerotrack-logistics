import {
  ACTIVE_DRIVER_ORDER_STATUSES,
  DRIVER_STALE_THRESHOLD_SECONDS,
  formatDisplayName,
  isTerminalStatus,
  type AdminAnalyticsResponse,
  type AdminLiveFleetDriver,
  type AdminLiveFleetResponse,
  type EligibleDriver,
  type Hub,
  type LiveDriverPosition,
  type Order,
  type OrderEvent,
  type OrderStatus,
  type PackageType,
  type PaginatedOrdersResponse,
  type Role,
  type VehicleType,
} from '@aerotrack/shared';
import { getDbPool } from '../db/pool.ts';
import { DriverPositionCache, OtpDisplayCache } from '../lib/redis.ts';

interface OrderJoinRow {
  id: string;
  order_number: string;
  customer_id: string;
  customer_name: string | null;
  customer_phone: string | null;
  driver_id: string | null;
  driver_name: string | null;
  driver_phone: string | null;
  driver_vehicle_number: string | null;
  driver_vehicle_type: VehicleType | null;
  hub_id: string | null;
  status: OrderStatus;
  package_type: PackageType;
  notes: string | null;
  pickup_address: string;
  pickup_lat: number;
  pickup_lng: number;
  drop_address: string;
  drop_lat: number;
  drop_lng: number;
  distance_km: string | number | null;
  estimated_duration_min: number | null;
  price_inr: number;
  driver_payout_inr: number;
  cancel_reason: string | null;
  route_geojson: [number, number][] | null;
  created_at: Date;
  updated_at: Date;
  assigned_at: Date | null;
  accepted_at: Date | null;
  arrived_at_pickup_at: Date | null;
  picked_up_at: Date | null;
  in_transit_at: Date | null;
  delivered_at: Date | null;
  cancelled_at: Date | null;
  failed_at: Date | null;
}

function toIso(d: Date | null): string | null {
  return d ? (d instanceof Date ? d.toISOString() : String(d)) : null;
}

async function mapOrderRow(row: OrderJoinRow, viewerRole: Role, viewerId: string): Promise<Order> {
  const canSeeOtp =
    viewerRole === 'CUSTOMER' &&
    row.customer_id === viewerId &&
    !isTerminalStatus(row.status);
  const deliveryOtp = canSeeOtp ? (await OtpDisplayCache.get(row.id)) ?? undefined : undefined;

  return {
    id: row.id,
    orderNumber: row.order_number,
    customerId: row.customer_id,
    customerName: row.customer_name ? formatDisplayName(row.customer_name) : undefined,
    customerPhone: row.customer_phone ?? undefined,
    driverId: row.driver_id,
    driverName: row.driver_name ? formatDisplayName(row.driver_name) : null,
    driverPhone: row.driver_phone,
    driverVehicleNumber: row.driver_vehicle_number,
    driverVehicleType: row.driver_vehicle_type,
    hubId: row.hub_id,
    status: row.status,
    packageType: row.package_type,
    notes: row.notes,
    pickupAddress: row.pickup_address,
    pickupLat: Number(row.pickup_lat),
    pickupLng: Number(row.pickup_lng),
    dropAddress: row.drop_address,
    dropLat: Number(row.drop_lat),
    dropLng: Number(row.drop_lng),
    distanceKm: row.distance_km !== null ? Number(row.distance_km) : null,
    estimatedDurationMin: row.estimated_duration_min,
    priceInr: row.price_inr,
    driverPayoutInr: row.driver_payout_inr,
    deliveryOtp,
    cancelReason: row.cancel_reason,
    routeCoordinates: row.route_geojson,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    assignedAt: toIso(row.assigned_at),
    acceptedAt: toIso(row.accepted_at),
    arrivedAtPickupAt: toIso(row.arrived_at_pickup_at),
    pickedUpAt: toIso(row.picked_up_at),
    inTransitAt: toIso(row.in_transit_at),
    deliveredAt: toIso(row.delivered_at),
    cancelledAt: toIso(row.cancelled_at),
    failedAt: toIso(row.failed_at),
  };
}

const BASE_SELECT = `
  SELECT o.*,
         c.full_name AS customer_name,
         c.phone AS customer_phone,
         d.full_name AS driver_name,
         d.phone AS driver_phone,
         d.vehicle_number AS driver_vehicle_number,
         d.vehicle_type AS driver_vehicle_type
  FROM orders o
  JOIN users c ON c.id = o.customer_id
  LEFT JOIN users d ON d.id = o.driver_id
`;

export interface AdminOrderFilters {
  status?: OrderStatus | 'ALL';
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export const OrderRepo = {
  async findRawOwnership(
    orderId: string,
  ): Promise<{ id: string; customerId: string; driverId: string | null; status: OrderStatus } | null> {
    const res = await getDbPool().query<{
      id: string;
      customer_id: string;
      driver_id: string | null;
      status: OrderStatus;
    }>(`SELECT id, customer_id, driver_id, status FROM orders WHERE id = $1 LIMIT 1`, [orderId]);
    const r = res.rows[0];
    return r ? { id: r.id, customerId: r.customer_id, driverId: r.driver_id, status: r.status } : null;
  },

  async findByIdForViewer(orderId: string, viewerRole: Role, viewerId: string): Promise<Order | null> {
    const res = await getDbPool().query<OrderJoinRow>(`${BASE_SELECT} WHERE o.id = $1 LIMIT 1`, [orderId]);
    const row = res.rows[0];
    if (!row) return null;

    const eventsRes = await getDbPool().query<{
      id: string;
      order_id: string;
      actor_id: string | null;
      actor_role: Role | 'SYSTEM';
      actor_name: string | null;
      from_status: OrderStatus | null;
      to_status: OrderStatus;
      note: string | null;
      lat: number | null;
      lng: number | null;
      created_at: Date;
    }>(
      `SELECT e.id, e.order_id, e.actor_id, e.actor_role, u.full_name AS actor_name,
              e.from_status, e.to_status, e.note, e.lat, e.lng, e.created_at
       FROM order_events e
       LEFT JOIN users u ON u.id = e.actor_id
       WHERE e.order_id = $1
       ORDER BY e.created_at ASC`,
      [orderId],
    );

    const events: OrderEvent[] = eventsRes.rows.map((e) => ({
      id: e.id,
      orderId: e.order_id,
      actorId: e.actor_id,
      actorRole: e.actor_role,
      actorName: e.actor_name ? formatDisplayName(e.actor_name) : null,
      fromStatus: e.from_status,
      toStatus: e.to_status,
      note: e.note,
      lat: e.lat,
      lng: e.lng,
      createdAt: e.created_at.toISOString(),
    }));

    const mapped = await mapOrderRow(row, viewerRole, viewerId);

    let latestDriverPosition: LiveDriverPosition | null = null;
    if (mapped.driverId && ACTIVE_DRIVER_ORDER_STATUSES.includes(mapped.status)) {
      latestDriverPosition =
        (await DriverPositionCache.get(mapped.driverId)) ??
        (await OrderRepo.getDriverLatestPositionFallback(mapped.driverId, mapped.id));
    }

    return {
      ...mapped,
      events,
      latestDriverPosition,
    };
  },

  async getDriverLatestPositionFallback(
    driverId: string,
    orderId: string | null,
  ): Promise<LiveDriverPosition | null> {
    const res = await getDbPool().query<{
      lat: number;
      lng: number;
      speed_kmh: string | number;
      heading_deg: number;
      last_ping_at: Date;
    }>(
      `SELECT lat, lng, speed_kmh, heading_deg, last_ping_at
       FROM driver_locations
       WHERE driver_id = $1
       LIMIT 1`,
      [driverId],
    );
    const r = res.rows[0];
    if (!r) return null;
    const isStale =
      Date.now() - r.last_ping_at.getTime() > DRIVER_STALE_THRESHOLD_SECONDS * 1000;
    return {
      driverId,
      orderId,
      lat: Number(r.lat),
      lng: Number(r.lng),
      speedKmh: Number(r.speed_kmh ?? 0),
      headingDeg: Number(r.heading_deg ?? 0),
      timestamp: r.last_ping_at.toISOString(),
      isStale,
      etaMin: null,
      remainingKm: null,
      estimatedArrivalIso: null,
    };
  },

  async saveRouteCoordinates(orderId: string, coordinates: [number, number][]): Promise<void> {
    await getDbPool().query(
      `UPDATE orders SET route_geojson = $2::jsonb WHERE id = $1`,
      [orderId, JSON.stringify(coordinates)],
    );
  },

  async getAdminLiveFleet(): Promise<AdminLiveFleetResponse> {
    const pool = getDbPool();
    const [driversRes, hubsRes] = await Promise.all([
      pool.query<{
        id: string;
        role: Role;
        full_name: string;
        email: string;
        phone: string;
        must_change_password: boolean;
        is_active: boolean;
        vehicle_type: VehicleType | null;
        vehicle_number: string | null;
        created_at: Date;
        is_online: boolean | null;
        lat: number | null;
        lng: number | null;
        speed_kmh: string | number | null;
        heading_deg: number | null;
        last_ping_at: Date | null;
        today_deliveries_count: string | number;
        active_order_id: string | null;
        active_order_number: string | null;
        active_order_status: OrderStatus | null;
        active_order_pickup: string | null;
        active_order_drop: string | null;
        active_order_eta_min: number | null;
        active_order_distance_km: string | number | null;
        active_order_route: [number, number][] | null;
      }>(
        `SELECT u.id, u.role, u.full_name, u.email, u.phone,
                u.must_change_password, u.is_active, u.vehicle_type, u.vehicle_number, u.created_at,
                dl.is_online, dl.lat, dl.lng, dl.speed_kmh, dl.heading_deg, dl.last_ping_at,
                COALESCE(td.cnt, 0) AS today_deliveries_count,
                ao.id AS active_order_id,
                ao.order_number AS active_order_number,
                ao.status AS active_order_status,
                ao.pickup_address AS active_order_pickup,
                ao.drop_address AS active_order_drop,
                ao.estimated_duration_min AS active_order_eta_min,
                ao.distance_km AS active_order_distance_km,
                ao.route_geojson AS active_order_route
         FROM users u
         LEFT JOIN driver_locations dl ON dl.driver_id = u.id
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS cnt
           FROM orders o
           WHERE o.driver_id = u.id
             AND o.status = 'DELIVERED'
             AND (o.delivered_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
         ) td ON TRUE
         LEFT JOIN LATERAL (
           SELECT o.id, o.order_number, o.status, o.pickup_address, o.drop_address,
                  o.estimated_duration_min, o.distance_km, o.route_geojson
           FROM orders o
           WHERE o.driver_id = u.id
             AND o.status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED_AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT')
           LIMIT 1
         ) ao ON TRUE
         WHERE u.role = 'DRIVER'
         ORDER BY u.created_at ASC`,
      ),
      pool.query<{
        id: string;
        code: string;
        name: string;
        locality: string;
        address: string;
        lat: number;
        lng: number;
        is_active: boolean;
      }>(
        `SELECT id, code, name, locality, address, lat, lng, is_active
         FROM hubs
         WHERE is_active = TRUE
         ORDER BY code ASC`,
      ),
    ]);

    const nowMs = Date.now();
    const drivers: AdminLiveFleetDriver[] = await Promise.all(
      driversRes.rows.map(async (r) => {
        const cached = await DriverPositionCache.get(r.id);
        const lastPingIso = cached?.timestamp ?? (r.last_ping_at ? r.last_ping_at.toISOString() : null);
        const lastPingMs = lastPingIso ? new Date(lastPingIso).getTime() : 0;
        const isOnline = Boolean(r.is_active && r.is_online);
        // Mark "no signal" strictly after 60s without a ping (only for online drivers)
        const isStale =
          isOnline &&
          (!lastPingMs || nowMs - lastPingMs > DRIVER_STALE_THRESHOLD_SECONDS * 1000);

        return {
          id: r.id,
          role: r.role,
          fullName: formatDisplayName(r.full_name),
          email: r.email,
          phone: r.phone,
          mustChangePassword: r.must_change_password,
          isActive: r.is_active,
          vehicleType: r.vehicle_type,
          vehicleNumber: r.vehicle_number,
          createdAt: r.created_at.toISOString(),
          isOnline,
          lat: cached?.lat ?? (r.lat !== null ? Number(r.lat) : null),
          lng: cached?.lng ?? (r.lng !== null ? Number(r.lng) : null),
          speedKmh: cached?.speedKmh ?? Number(r.speed_kmh ?? 0),
          headingDeg: cached?.headingDeg ?? Number(r.heading_deg ?? 0),
          lastPingAt: lastPingIso,
          isStale,
          todayDeliveriesCount: Number(r.today_deliveries_count ?? 0),
          activeOrderId: r.active_order_id,
          activeOrderNumber: r.active_order_number,
          activeOrderStatus: r.active_order_status,
          activeOrderPickupAddress: r.active_order_pickup,
          activeOrderDropAddress: r.active_order_drop,
          etaMin:
            r.active_order_id && cached?.orderId === r.active_order_id && cached.etaMin !== undefined
              ? cached.etaMin
              : r.active_order_eta_min,
          remainingKm:
            r.active_order_id && cached?.orderId === r.active_order_id && cached.remainingKm !== undefined
              ? cached.remainingKm
              : r.active_order_distance_km !== null
                ? Number(r.active_order_distance_km)
                : null,
          activeOrderRouteCoordinates: r.active_order_route,
        };
      }),
    );

    const hubs: Hub[] = hubsRes.rows.map((h) => ({
      id: h.id,
      code: h.code,
      name: h.name,
      locality: h.locality,
      address: h.address,
      lat: Number(h.lat),
      lng: Number(h.lng),
      isActive: h.is_active,
    }));

    return { drivers, hubs };
  },

  async listForCustomer(customerId: string): Promise<Order[]> {
    const res = await getDbPool().query<OrderJoinRow>(
      `${BASE_SELECT} WHERE o.customer_id = $1 ORDER BY o.created_at DESC`,
      [customerId],
    );
    return Promise.all(res.rows.map((r) => mapOrderRow(r, 'CUSTOMER', customerId)));
  },

  async listForDriver(driverId: string): Promise<Order[]> {
    const res = await getDbPool().query<OrderJoinRow>(
      `${BASE_SELECT} WHERE o.driver_id = $1 ORDER BY o.created_at DESC`,
      [driverId],
    );
    return Promise.all(res.rows.map((r) => mapOrderRow(r, 'DRIVER', driverId)));
  },

  async getDriverTodayStats(driverId: string): Promise<{
    isOnline: boolean;
    todayCompletedCount: number;
    todayEarningsInr: number;
  }> {
    const [locRes, statsRes] = await Promise.all([
      getDbPool().query<{ is_online: boolean }>(
        `SELECT is_online FROM driver_locations WHERE driver_id = $1 LIMIT 1`,
        [driverId],
      ),
      getDbPool().query<{ cnt: string; earnings: string }>(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(driver_payout_inr), 0) AS earnings
         FROM orders
         WHERE driver_id = $1
           AND status = 'DELIVERED'
           AND (delivered_at AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`,
        [driverId],
      ),
    ]);
    return {
      isOnline: Boolean(locRes.rows[0]?.is_online),
      todayCompletedCount: Number(statsRes.rows[0]?.cnt ?? 0),
      todayEarningsInr: Number(statsRes.rows[0]?.earnings ?? 0),
    };
  },

  async listAllForAdmin(adminId: string): Promise<Order[]> {
    const res = await getDbPool().query<OrderJoinRow>(`${BASE_SELECT} ORDER BY o.created_at DESC`);
    return Promise.all(res.rows.map((r) => mapOrderRow(r, 'ADMIN', adminId)));
  },

  async listForAdminFiltered(
    adminId: string,
    filters: AdminOrderFilters,
  ): Promise<PaginatedOrdersResponse> {
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.status && filters.status !== 'ALL') {
      params.push(filters.status);
      conditions.push(`o.status = $${params.length}`);
    }

    if (filters.search && filters.search.trim().length > 0) {
      params.push(`%${filters.search.trim()}%`);
      const idx = params.length;
      conditions.push(
        `(o.order_number ILIKE $${idx} OR c.full_name ILIKE $${idx} OR c.phone ILIKE $${idx} OR o.pickup_address ILIKE $${idx} OR o.drop_address ILIKE $${idx})`,
      );
    }

    if (filters.dateFrom) {
      params.push(filters.dateFrom);
      conditions.push(`(o.created_at AT TIME ZONE 'Asia/Kolkata')::date >= $${params.length}::date`);
    }

    if (filters.dateTo) {
      params.push(filters.dateTo);
      conditions.push(`(o.created_at AT TIME ZONE 'Asia/Kolkata')::date <= $${params.length}::date`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const page = Math.max(1, filters.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, filters.pageSize ?? 15));
    const offset = (page - 1) * pageSize;

    const countRes = await getDbPool().query<{ total: string }>(
      `SELECT COUNT(*) AS total
       FROM orders o
       JOIN users c ON c.id = o.customer_id
       ${whereClause}`,
      params,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const dataParams = [...params, pageSize, offset];
    const rowsRes = await getDbPool().query<OrderJoinRow>(
      `${BASE_SELECT}
       ${whereClause}
       ORDER BY o.created_at DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams,
    );

    const orders = await Promise.all(rowsRes.rows.map((r) => mapOrderRow(r, 'ADMIN', adminId)));
    const totalPages = Math.max(1, Math.ceil(total / pageSize));

    return {
      orders,
      total,
      page,
      pageSize,
      totalPages,
    };
  },

  async listEligibleDriversForPickup(pickupLat: number, pickupLng: number): Promise<EligibleDriver[]> {
    const res = await getDbPool().query<{
      id: string;
      full_name: string;
      phone: string;
      vehicle_type: VehicleType | null;
      vehicle_number: string | null;
      lat: number;
      lng: number;
      last_ping_at: Date;
      distance_m: string | number;
    }>(
      `SELECT u.id, u.full_name, u.phone, u.vehicle_type, u.vehicle_number,
              dl.lat, dl.lng, dl.last_ping_at,
              ST_Distance(
                dl.location::geography,
                ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography
              ) AS distance_m
       FROM users u
       JOIN driver_locations dl ON dl.driver_id = u.id
       WHERE u.role = 'DRIVER'
         AND u.is_active = TRUE
         AND dl.is_online = TRUE
         AND NOT EXISTS (
           SELECT 1
           FROM orders ao
           WHERE ao.driver_id = u.id
             AND ao.status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED_AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT')
         )
       ORDER BY distance_m ASC`,
      [pickupLat, pickupLng],
    );

    return res.rows.map((r) => ({
      id: r.id,
      fullName: formatDisplayName(r.full_name),
      phone: r.phone,
      vehicleType: r.vehicle_type,
      vehicleNumber: r.vehicle_number,
      distanceKm: Math.round((Number(r.distance_m) / 1000) * 10) / 10,
      lat: Number(r.lat),
      lng: Number(r.lng),
      lastPingAt: r.last_ping_at.toISOString(),
    }));
  },

  async getAdminAnalytics(): Promise<AdminAnalyticsResponse> {
    const pool = getDbPool();

    const [summaryRes, dailyRes, driversRes] = await Promise.all([
      pool.query<{
        total_orders: string;
        delivered_count: string;
        failed_count: string;
        total_revenue_inr: string;
        total_distance_km: string;
        avg_delivery_min: string | null;
        on_time_count: string;
        timed_delivered_count: string;
      }>(
        `SELECT
           COUNT(*) AS total_orders,
           COUNT(*) FILTER (WHERE status = 'DELIVERED') AS delivered_count,
           COUNT(*) FILTER (WHERE status = 'FAILED') AS failed_count,
           COALESCE(SUM(price_inr) FILTER (WHERE status = 'DELIVERED'), 0) AS total_revenue_inr,
           COALESCE(SUM(distance_km), 0) AS total_distance_km,
           AVG(EXTRACT(EPOCH FROM (delivered_at - picked_up_at)) / 60.0)
             FILTER (WHERE status = 'DELIVERED' AND delivered_at IS NOT NULL AND picked_up_at IS NOT NULL) AS avg_delivery_min,
           COUNT(*) FILTER (
             WHERE status = 'DELIVERED'
               AND delivered_at IS NOT NULL
               AND picked_up_at IS NOT NULL
               AND delivered_at <= picked_up_at + ((COALESCE(estimated_duration_min, 30) + 10) * INTERVAL '1 minute')
           ) AS on_time_count,
           COUNT(*) FILTER (
             WHERE status = 'DELIVERED' AND delivered_at IS NOT NULL AND picked_up_at IS NOT NULL
           ) AS timed_delivered_count
         FROM orders`,
      ),
      pool.query<{
        day_str: string;
        label: string;
        delivered: string;
        failed: string;
      }>(
        `WITH days AS (
           SELECT generate_series(
             (NOW() AT TIME ZONE 'Asia/Kolkata')::date - 6,
             (NOW() AT TIME ZONE 'Asia/Kolkata')::date,
             '1 day'::interval
           )::date AS d
         )
         SELECT
           to_char(days.d, 'YYYY-MM-DD') AS day_str,
           to_char(days.d, 'DD Mon') AS label,
           COUNT(o.id) FILTER (WHERE o.status = 'DELIVERED') AS delivered,
           COUNT(o.id) FILTER (WHERE o.status = 'FAILED') AS failed
         FROM days
         LEFT JOIN orders o
           ON (COALESCE(o.delivered_at, o.updated_at) AT TIME ZONE 'Asia/Kolkata')::date = days.d
           AND o.status IN ('DELIVERED', 'FAILED')
         GROUP BY days.d
         ORDER BY days.d ASC`,
      ),
      pool.query<{
        driver_id: string;
        full_name: string;
        vehicle_number: string | null;
        completed_count: string;
        avg_delivery_min: string | null;
      }>(
        `SELECT
           u.id AS driver_id,
           u.full_name,
           u.vehicle_number,
           COUNT(o.id) AS completed_count,
           AVG(EXTRACT(EPOCH FROM (o.delivered_at - o.picked_up_at)) / 60.0)
             FILTER (WHERE o.delivered_at IS NOT NULL AND o.picked_up_at IS NOT NULL) AS avg_delivery_min
         FROM orders o
         JOIN users u ON u.id = o.driver_id
         WHERE o.status = 'DELIVERED'
         GROUP BY u.id, u.full_name, u.vehicle_number
         ORDER BY completed_count DESC, avg_delivery_min ASC NULLS LAST
         LIMIT 5`,
      ),
    ]);

    const s = summaryRes.rows[0]!;
    const timedCount = Number(s.timed_delivered_count);
    const onTimeCount = Number(s.on_time_count);

    return {
      totalOrders: Number(s.total_orders),
      deliveredCount: Number(s.delivered_count),
      failedCount: Number(s.failed_count),
      totalRevenueInr: Number(s.total_revenue_inr),
      totalDistanceKm: Math.round(Number(s.total_distance_km) * 10) / 10,
      avgDeliveryMin:
        s.avg_delivery_min !== null ? Math.max(1, Math.round(Number(s.avg_delivery_min))) : null,
      onTimePercent: timedCount > 0 ? Math.round((onTimeCount / timedCount) * 100) : null,
      deliveriesByDay: dailyRes.rows.map((r) => ({
        day: r.day_str,
        label: r.label,
        delivered: Number(r.delivered),
        failed: Number(r.failed),
      })),
      topDrivers: driversRes.rows.map((r) => ({
        driverId: r.driver_id,
        fullName: formatDisplayName(r.full_name),
        vehicleNumber: r.vehicle_number,
        completedCount: Number(r.completed_count),
        avgDeliveryMin:
          r.avg_delivery_min !== null ? Math.max(1, Math.round(Number(r.avg_delivery_min))) : null,
      })),
    };
  },
};
