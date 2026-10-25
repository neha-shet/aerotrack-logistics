-- ====================================================================
-- AEROTRACK ENTERPRISE GEOSPATIAL LOGISTICS SCHEMA
-- Architecture: PostGIS + UUIDs + Strict State Enums + Append-Only Audit
-- ====================================================================

-- 1. Enable PostGIS & Cryptographic UUID generation
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 2. Define Strict Domain Enums for State Machine & Role Enforcement
DO $$ BEGIN
    CREATE TYPE user_role AS ENUM ('customer', 'driver', 'admin');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
    CREATE TYPE order_status AS ENUM ('pending', 'accepted', 'picked_up', 'in_transit', 'delivered', 'cancelled');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

-- 3. The Users Table (UUIDs prevent ID enumeration attacks)
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    role user_role NOT NULL,
    first_name VARCHAR(50) NOT NULL,
    last_name VARCHAR(50) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    
    -- Driver-specific metadata
    vehicle_plate VARCHAR(20),
    is_active BOOLEAN DEFAULT true,
    
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- 4. The Orders Table (Core State Hub with PostGIS Geometries)
CREATE TABLE IF NOT EXISTS orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_code VARCHAR(20) UNIQUE NOT NULL,
    customer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    driver_id UUID REFERENCES users(id) ON DELETE SET NULL,
    
    status order_status NOT NULL DEFAULT 'pending',
    
    -- Spatial endpoints for route calculation (WGS 84 Point representation)
    pickup_location GEOMETRY(Point, 4326) NOT NULL,
    dropoff_location GEOMETRY(Point, 4326) NOT NULL,
    
    pickup_address VARCHAR(255) NOT NULL,
    dropoff_address VARCHAR(255) NOT NULL,
    
    -- Financial tracking
    total_fare DECIMAL(10, 2) NOT NULL CHECK (total_fare >= 0),
    
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    accepted_at TIMESTAMPTZ,
    picked_up_at TIMESTAMPTZ,
    in_transit_at TIMESTAMPTZ,
    delivered_at TIMESTAMPTZ,
    cancelled_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_driver ON orders(driver_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_pickup_geom ON orders USING GIST (pickup_location);
CREATE INDEX IF NOT EXISTS idx_orders_dropoff_geom ON orders USING GIST (dropoff_location);

-- 5. Hot Cache: Driver Latest Locations (For 60Hz query speed)
CREATE TABLE IF NOT EXISTS driver_locations (
    driver_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    driver_code VARCHAR(50) UNIQUE NOT NULL,
    status VARCHAR(20) DEFAULT 'in_transit',
    current_order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
    speed_kmh DECIMAL(5, 2) DEFAULT 0.0,
    heading_degrees INTEGER CHECK (heading_degrees >= 0 AND heading_degrees <= 360),
    last_updated TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    location GEOMETRY(Point, 4326) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_driver_locations_geom ON driver_locations USING GIST (location);

-- 6. The Append-Only Location History Table (Auditing & Route Replay)
CREATE TABLE IF NOT EXISTS location_history (
    id BIGSERIAL PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    driver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    
    -- Exact coordinate ping
    location GEOMETRY(Point, 4326) NOT NULL,
    
    -- Telemetry metrics for QA testing & SDET regression verification
    speed_kmh DECIMAL(5, 2),
    heading_degrees INTEGER CHECK (heading_degrees >= 0 AND heading_degrees <= 360),
    battery_level INTEGER,
    network_status VARCHAR(20) DEFAULT '5G',
    is_offline_sync BOOLEAN DEFAULT false,
    
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_location_history_geom ON location_history USING GIST (location);
CREATE INDEX IF NOT EXISTS idx_location_history_order_time ON location_history(order_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_location_history_driver ON location_history(driver_id, recorded_at DESC);

-- 7. Seed Core Data (Users, Couriers, and Enterprise Orders)
INSERT INTO users (id, role, first_name, last_name, email, password_hash, vehicle_plate, is_active)
VALUES 
    ('11111111-1111-1111-1111-111111111111', 'admin', 'Elena', 'Rostova', 'admin@aerotrack.io', '$2a$10$X8m1gq6pZ5...mockhash', NULL, true),
    ('22222222-2222-2222-2222-222222222222', 'customer', 'Sophia', 'Mercer', 'sophia@techsf.com', '$2a$10$X8m1gq6pZ5...mockhash', NULL, true),
    ('33333333-3333-3333-3333-333333333333', 'customer', 'Marcus', 'Brody', 'marcus@pacwest.com', '$2a$10$X8m1gq6pZ5...mockhash', NULL, true),
    ('44444444-4444-4444-4444-444444444444', 'driver', 'Alex', 'Rivera', 'alex.rivera@aerotrack.io', '$2a$10$X8m1gq6pZ5...mockhash', 'CA-7XY912', true),
    ('55555555-5555-5555-5555-555555555555', 'driver', 'Maya', 'Chen', 'maya.chen@aerotrack.io', '$2a$10$X8m1gq6pZ5...mockhash', 'CA-4BK204', true),
    ('66666666-6666-6666-6666-666666666666', 'driver', 'Liam', 'Vance', 'liam.vance@aerotrack.io', '$2a$10$X8m1gq6pZ5...mockhash', 'CA-9RF831', true)
ON CONFLICT (email) DO NOTHING;

-- Seed Sample Orders
INSERT INTO orders (
    id, order_code, customer_id, driver_id, status, 
    pickup_location, dropoff_location, pickup_address, dropoff_address, total_fare
) VALUES 
    (
        'aaaa1111-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
        'ORD-8291',
        '22222222-2222-2222-2222-222222222222',
        '44444444-4444-4444-4444-444444444444',
        'in_transit',
        ST_SetSRID(ST_MakePoint(-122.4194, 37.7749), 4326),
        ST_SetSRID(ST_MakePoint(-122.3995, 37.7901), 4326),
        'Civic Center Warehouse #4',
        '450 Mission St Financial Hub',
        48.50
    ),
    (
        'bbbb2222-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        'ORD-9104',
        '33333333-3333-3333-3333-333333333333',
        '55555555-5555-5555-5555-555555555555',
        'picked_up',
        ST_SetSRID(ST_MakePoint(-122.4350, 37.7600), 4326),
        ST_SetSRID(ST_MakePoint(-122.3995, 37.7901), 4326),
        'Castro Depot Hub',
        '450 Mission St Financial Hub',
        34.00
    )
ON CONFLICT (order_code) DO NOTHING;
