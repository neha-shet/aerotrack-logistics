-- ============================================================================
-- AeroTrack Bengaluru — Migration 001: Core Schema (PostGIS + RBAC + FSM)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Domain Enums
DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('ADMIN', 'DRIVER', 'CUSTOMER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE order_status AS ENUM (
    'PLACED',
    'ASSIGNED',
    'ACCEPTED',
    'ARRIVED_AT_PICKUP',
    'PICKED_UP',
    'IN_TRANSIT',
    'DELIVERED',
    'CANCELLED',
    'FAILED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE package_type AS ENUM (
    'DOCUMENTS',
    'PARCEL',
    'FOOD',
    'ELECTRONICS',
    'GROCERIES',
    'FRAGILE'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE vehicle_type AS ENUM ('TWO_WHEELER', 'CARGO_AUTO', 'MINI_TRUCK');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- 2. Users (Admin, Drivers, Customers)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  role user_role NOT NULL,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  phone VARCHAR(20) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,

  -- Driver-specific fields (NULL for non-drivers)
  vehicle_type vehicle_type,
  vehicle_number VARCHAR(24) UNIQUE,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
CREATE INDEX IF NOT EXISTS idx_users_active ON users(role, is_active);

-- 3. Rotating Refresh Tokens (httpOnly Cookie Auth)
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(128) NOT NULL UNIQUE,
  family_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id);

-- 4. Bengaluru Fulfilment Hubs
CREATE TABLE IF NOT EXISTS hubs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(20) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  locality VARCHAR(80) NOT NULL,
  address VARCHAR(255) NOT NULL,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN 12.80 AND 13.20),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN 77.40 AND 77.80),
  location GEOMETRY(Point, 4326) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hubs_location ON hubs USING GIST (location);

-- 5. Delivery Orders (Bengaluru Bounds + OTP + Single-Active-Order Constraint)
CREATE TABLE IF NOT EXISTS orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_number VARCHAR(24) NOT NULL UNIQUE,
  customer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  driver_id UUID REFERENCES users(id) ON DELETE SET NULL,
  hub_id UUID REFERENCES hubs(id) ON DELETE SET NULL,

  status order_status NOT NULL DEFAULT 'PLACED',
  package_type package_type NOT NULL DEFAULT 'PARCEL',
  notes TEXT,

  pickup_address VARCHAR(255) NOT NULL,
  pickup_lat DOUBLE PRECISION NOT NULL CHECK (pickup_lat BETWEEN 12.80 AND 13.20),
  pickup_lng DOUBLE PRECISION NOT NULL CHECK (pickup_lng BETWEEN 77.40 AND 77.80),
  pickup_geom GEOMETRY(Point, 4326) NOT NULL,

  drop_address VARCHAR(255) NOT NULL,
  drop_lat DOUBLE PRECISION NOT NULL CHECK (drop_lat BETWEEN 12.80 AND 13.20),
  drop_lng DOUBLE PRECISION NOT NULL CHECK (drop_lng BETWEEN 77.40 AND 77.80),
  drop_geom GEOMETRY(Point, 4326) NOT NULL,

  distance_km NUMERIC(6, 2) CHECK (distance_km >= 0),
  estimated_duration_min INTEGER CHECK (estimated_duration_min >= 0),
  price_inr INTEGER NOT NULL CHECK (price_inr >= 0),
  driver_payout_inr INTEGER NOT NULL CHECK (driver_payout_inr >= 0),

  -- Delivery verification OTP (hash verified on completion; plaintext visible only to customer)
  delivery_otp_hash VARCHAR(255) NOT NULL,
  delivery_otp_plain VARCHAR(6) NOT NULL,

  cancel_reason TEXT,
  route_geojson JSONB,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  assigned_at TIMESTAMPTZ,
  accepted_at TIMESTAMPTZ,
  arrived_at_pickup_at TIMESTAMPTZ,
  picked_up_at TIMESTAMPTZ,
  in_transit_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_driver ON orders(driver_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_pickup_geom ON orders USING GIST (pickup_geom);
CREATE INDEX IF NOT EXISTS idx_orders_drop_geom ON orders USING GIST (drop_geom);

-- Enforce at most ONE active order per driver at the database level
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_one_active_per_driver
  ON orders(driver_id)
  WHERE driver_id IS NOT NULL
    AND status IN ('ASSIGNED', 'ACCEPTED', 'ARRIVED_AT_PICKUP', 'PICKED_UP', 'IN_TRANSIT');

-- 6. Append-Only Order Lifecycle Events (Powers Timeline UI)
CREATE TABLE IF NOT EXISTS order_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role VARCHAR(16) NOT NULL,
  from_status order_status,
  to_status order_status NOT NULL,
  note TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  location GEOMETRY(Point, 4326),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events(order_id, created_at ASC);

-- 7. Latest Driver Telemetry & Online Availability
CREATE TABLE IF NOT EXISTS driver_locations (
  driver_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  is_online BOOLEAN NOT NULL DEFAULT FALSE,
  lat DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN 12.80 AND 13.20),
  lng DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN 77.40 AND 77.80),
  location GEOMETRY(Point, 4326) NOT NULL,
  speed_kmh NUMERIC(5, 2) NOT NULL DEFAULT 0,
  heading_deg INTEGER NOT NULL DEFAULT 0 CHECK (heading_deg BETWEEN 0 AND 360),
  last_ping_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_driver_locations_geom ON driver_locations USING GIST (location);
CREATE INDEX IF NOT EXISTS idx_driver_locations_online ON driver_locations(is_online, last_ping_at DESC);

-- 8. Batched Append-Only Location History (Route Replay & Audit)
CREATE TABLE IF NOT EXISTS location_history (
  id BIGSERIAL PRIMARY KEY,
  order_id UUID REFERENCES orders(id) ON DELETE CASCADE,
  driver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  location GEOMETRY(Point, 4326) NOT NULL,
  speed_kmh NUMERIC(5, 2) NOT NULL DEFAULT 0,
  heading_deg INTEGER NOT NULL DEFAULT 0 CHECK (heading_deg BETWEEN 0 AND 360),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_location_history_order ON location_history(order_id, recorded_at ASC);
CREATE INDEX IF NOT EXISTS idx_location_history_driver ON location_history(driver_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_location_history_geom ON location_history USING GIST (location);
