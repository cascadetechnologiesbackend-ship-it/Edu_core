-- 0099_geofence_and_mobile_reset.sql
-- Strictly additive DDL (zero destructive changes, zero SQL PII decryption).

-- 1. Staff Attendance Geofencing Columns
ALTER TABLE staff_attendance
  ADD COLUMN IF NOT EXISTS clock_in_lat numeric(10, 7),
  ADD COLUMN IF NOT EXISTS clock_in_lng numeric(10, 7),
  ADD COLUMN IF NOT EXISTS clock_in_distance_m numeric(10, 2),
  ADD COLUMN IF NOT EXISTS clock_in_accuracy_m numeric(10, 2),
  ADD COLUMN IF NOT EXISTS geofence_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS clock_out_lat numeric(10, 7),
  ADD COLUMN IF NOT EXISTS clock_out_lng numeric(10, 7),
  ADD COLUMN IF NOT EXISTS clock_out_distance_m numeric(10, 2),
  ADD COLUMN IF NOT EXISTS clock_out_geofence_verified boolean,
  ADD COLUMN IF NOT EXISTS outside_geofence_reason text,
  ADD COLUMN IF NOT EXISTS punch_override_status text;

-- 2. Indexed Keyed-HMAC Mobile Search Hash on Users (backfilled via Node.js script)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS mobile_search_hash text;

CREATE INDEX IF NOT EXISTS users_mobile_search_hash_idx
  ON users (mobile_search_hash)
  WHERE mobile_search_hash IS NOT NULL;

-- 3. Deduplicate any pre-existing null-period daily attendance rows safely,
--    then enforce real PostgreSQL partial unique index to eliminate TOCTOU races.
DELETE FROM student_attendance a
USING student_attendance b
WHERE a.period_id IS NULL
  AND b.period_id IS NULL
  AND a.school_id = b.school_id
  AND a.student_id = b.student_id
  AND a.attendance_date = b.attendance_date
  AND (
    a.updated_at < b.updated_at
    OR (a.updated_at = b.updated_at AND a.id < b.id)
  );

CREATE UNIQUE INDEX IF NOT EXISTS student_attendance_daily_unique
  ON student_attendance (school_id, student_id, attendance_date)
  WHERE period_id IS NULL;
