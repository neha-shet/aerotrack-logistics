-- ============================================================================
-- AeroTrack Bengaluru — Migration 002: Hash-only OTP Storage & Attempt Lockout
-- ============================================================================

-- 1. Drop plaintext OTP column so PostgreSQL stores ONLY the salted bcrypt hash
ALTER TABLE orders
  DROP COLUMN IF EXISTS delivery_otp_plain;

-- 2. Track failed OTP verification attempts (lockout after 5 wrong attempts)
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS otp_failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (otp_failed_attempts >= 0),
  ADD COLUMN IF NOT EXISTS otp_locked_at TIMESTAMPTZ;

-- 3. Sequence for human-friendly Bengaluru order numbers (AT-BLR-1050, ...)
CREATE SEQUENCE IF NOT EXISTS order_number_seq START WITH 1050 INCREMENT BY 1;
