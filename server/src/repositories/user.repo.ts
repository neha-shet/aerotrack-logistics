import {
  formatDisplayName,
  type AdminDriverSummary,
  type OrderStatus,
  type Role,
  type UserPublic,
  type VehicleType,
} from '@aerotrack/shared';
import { getDbPool } from '../db/pool.ts';

export interface UserRow {
  id: string;
  role: Role;
  full_name: string;
  email: string;
  phone: string;
  password_hash: string;
  must_change_password: boolean;
  is_active: boolean;
  vehicle_type: VehicleType | null;
  vehicle_number: string | null;
  created_at: Date;
}

export function mapUserRowToPublic(row: UserRow): UserPublic {
  return {
    id: row.id,
    role: row.role,
    fullName: formatDisplayName(row.full_name),
    email: row.email,
    phone: row.phone,
    mustChangePassword: row.must_change_password,
    isActive: row.is_active,
    vehicleType: row.vehicle_type,
    vehicleNumber: row.vehicle_number,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

export const UserRepo = {
  async findByEmail(email: string): Promise<UserRow | null> {
    const res = await getDbPool().query<UserRow>(
      `SELECT id, role, full_name, email, phone, password_hash, must_change_password,
              is_active, vehicle_type, vehicle_number, created_at
       FROM users
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1`,
      [email.trim()],
    );
    return res.rows[0] ?? null;
  },

  async findById(id: string): Promise<UserRow | null> {
    const res = await getDbPool().query<UserRow>(
      `SELECT id, role, full_name, email, phone, password_hash, must_change_password,
              is_active, vehicle_type, vehicle_number, created_at
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [id],
    );
    return res.rows[0] ?? null;
  },

  async createCustomer(input: {
    fullName: string;
    email: string;
    phone: string;
    passwordHash: string;
  }): Promise<UserRow> {
    const res = await getDbPool().query<UserRow>(
      `INSERT INTO users (role, full_name, email, phone, password_hash, must_change_password, is_active)
       VALUES ('CUSTOMER', $1, $2, $3, $4, FALSE, TRUE)
       RETURNING id, role, full_name, email, phone, password_hash, must_change_password,
                 is_active, vehicle_type, vehicle_number, created_at`,
      [
        formatDisplayName(input.fullName),
        input.email.trim().toLowerCase(),
        input.phone.trim(),
        input.passwordHash,
      ],
    );
    return res.rows[0]!;
  },

  async createDriver(input: {
    fullName: string;
    email: string;
    phone: string;
    passwordHash: string;
    vehicleType: VehicleType;
    vehicleNumber: string;
    startLat: number;
    startLng: number;
  }): Promise<UserRow> {
    const client = await getDbPool().connect();
    try {
      await client.query('BEGIN');
      const res = await client.query<UserRow>(
        `INSERT INTO users (
           role, full_name, email, phone, password_hash,
           must_change_password, is_active, vehicle_type, vehicle_number
         )
         VALUES ('DRIVER', $1, $2, $3, $4, TRUE, TRUE, $5, $6)
         RETURNING id, role, full_name, email, phone, password_hash, must_change_password,
                   is_active, vehicle_type, vehicle_number, created_at`,
        [
          formatDisplayName(input.fullName),
          input.email.trim().toLowerCase(),
          input.phone.trim(),
          input.passwordHash,
          input.vehicleType,
          input.vehicleNumber.trim().toUpperCase(),
        ],
      );
      const driver = res.rows[0]!;
      await client.query(
        `INSERT INTO driver_locations (driver_id, is_online, lat, lng, location, speed_kmh, heading_deg)
         VALUES ($1, FALSE, $2, $3, ST_SetSRID(ST_MakePoint($3, $2), 4326), 0, 0)`,
        [driver.id, input.startLat, input.startLng],
      );
      await client.query('COMMIT');
      return driver;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async updatePassword(userId: string, newPasswordHash: string): Promise<UserRow | null> {
    const res = await getDbPool().query<UserRow>(
      `UPDATE users
       SET password_hash = $2, must_change_password = FALSE, updated_at = NOW()
       WHERE id = $1
       RETURNING id, role, full_name, email, phone, password_hash, must_change_password,
                 is_active, vehicle_type, vehicle_number, created_at`,
      [userId, newPasswordHash],
    );
    return res.rows[0] ?? null;
  },

  async setDriverActiveStatus(driverId: string, isActive: boolean): Promise<UserRow | null> {
    const client = await getDbPool().connect();
    try {
      await client.query('BEGIN');
      const res = await client.query<UserRow>(
        `UPDATE users
         SET is_active = $2, updated_at = NOW()
         WHERE id = $1 AND role = 'DRIVER'
         RETURNING id, role, full_name, email, phone, password_hash, must_change_password,
                   is_active, vehicle_type, vehicle_number, created_at`,
        [driverId, isActive],
      );
      const updated = res.rows[0] ?? null;
      if (!updated) {
        await client.query('ROLLBACK');
        return null;
      }
      if (!isActive) {
        await client.query(
          `UPDATE driver_locations SET is_online = FALSE, updated_at = NOW() WHERE driver_id = $1`,
          [driverId],
        );
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
          [driverId],
        );
      }
      await client.query('COMMIT');
      return updated;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  },

  async listDrivers(): Promise<AdminDriverSummary[]> {
    const res = await getDbPool().query<
      UserRow & {
        is_online: boolean | null;
        lat: number | null;
        lng: number | null;
        last_ping_at: Date | null;
        today_deliveries_count: string | number;
        active_order_id: string | null;
        active_order_number: string | null;
        active_order_status: OrderStatus | null;
      }
    >(
      `SELECT u.id, u.role, u.full_name, u.email, u.phone, u.password_hash,
              u.must_change_password, u.is_active, u.vehicle_type, u.vehicle_number, u.created_at,
              dl.is_online, dl.lat, dl.lng, dl.last_ping_at,
              COALESCE(td.cnt, 0) AS today_deliveries_count,
              ao.id AS active_order_id,
              ao.order_number AS active_order_number,
              ao.status AS active_order_status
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
         SELECT o.id, o.order_number, o.status
         FROM orders o
         WHERE o.driver_id = u.id
           AND o.status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED_AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT')
         LIMIT 1
       ) ao ON TRUE
       WHERE u.role = 'DRIVER'
       ORDER BY u.created_at ASC`,
    );
    return res.rows.map((r) => ({
      ...mapUserRowToPublic(r),
      isOnline: Boolean(r.is_online),
      lat: r.lat,
      lng: r.lng,
      lastPingAt: r.last_ping_at ? r.last_ping_at.toISOString() : null,
      todayDeliveriesCount: Number(r.today_deliveries_count ?? 0),
      activeOrderId: r.active_order_id,
      activeOrderNumber: r.active_order_number,
      activeOrderStatus: r.active_order_status,
    }));
  },
};
