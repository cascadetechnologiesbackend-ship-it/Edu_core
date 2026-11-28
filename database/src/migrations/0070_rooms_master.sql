-- Migration 0070: Rooms Master & Class Hub / Timetable / Exam Room Linkage (WP1)
-- Creates canonical `rooms` table with RLS + FORCE RLS, adds composite tenant-safe
-- `(room_id, school_id)` FKs to `sections`, `timetable_periods`, and `exam_schedules`,
-- and backfills one room per distinct canonicalized `UPPER(TRIM(sections.room_number))`.

BEGIN;

-- 1. Room Type Enum
DO $$ BEGIN
  CREATE TYPE room_type_enum AS ENUM ('CLASSROOM', 'LAB', 'HALL', 'LIBRARY', 'OTHER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Rooms Master Table
CREATE TABLE IF NOT EXISTS "rooms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "building" text,
  "floor" integer,
  "capacity" integer NOT NULL DEFAULT 30,
  "room_type" room_type_enum NOT NULL DEFAULT 'CLASSROOM',
  "is_exam_usable" boolean NOT NULL DEFAULT true,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz,
  CONSTRAINT "rooms_school_code_unique" UNIQUE ("school_id", "code"),
  CONSTRAINT "rooms_id_school_unique" UNIQUE ("id", "school_id"),
  CONSTRAINT "rooms_capacity_range_check" CHECK ("capacity" >= 1 AND "capacity" <= 999)
);

CREATE INDEX IF NOT EXISTS "rooms_school_active_idx"
  ON "rooms" ("school_id", "is_active");

-- 3. Row Level Security (Fail-Closed Tenant Isolation) & Role Grants
ALTER TABLE "rooms" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rooms" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rooms_tenant_isolation ON "rooms";
CREATE POLICY rooms_tenant_isolation ON "rooms"
  FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

DO $$
DECLARE
  app_role text;
BEGIN
  FOREACH app_role IN ARRAY ARRAY['schoolmitra_app', 'authenticated', 'app_user'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE rooms TO %I', app_role);
    END IF;
  END LOOP;
END $$;

-- 4. Additive room_id Columns & Uniform Composite Tenant-Safe FKs
-- Pattern: (room_id, school_id) REFERENCES rooms(id, school_id) ON DELETE RESTRICT
-- Postgres MATCH SIMPLE permits room_id IS NULL while enforcing same-school integrity whenever set.

-- 4a. sections
ALTER TABLE "sections"
  ADD COLUMN IF NOT EXISTS "room_id" uuid;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'sections_room_school_fk'
  ) THEN
    ALTER TABLE "sections"
      ADD CONSTRAINT "sections_room_school_fk"
      FOREIGN KEY ("room_id", "school_id")
      REFERENCES "rooms"("id", "school_id")
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "sections_room_idx"
  ON "sections" ("room_id");

-- 4b. timetable_periods
ALTER TABLE "timetable_periods"
  ADD COLUMN IF NOT EXISTS "room_id" uuid;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'timetable_periods_room_school_fk'
  ) THEN
    ALTER TABLE "timetable_periods"
      ADD CONSTRAINT "timetable_periods_room_school_fk"
      FOREIGN KEY ("room_id", "school_id")
      REFERENCES "rooms"("id", "school_id")
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "timetable_periods_room_day_idx"
  ON "timetable_periods" ("room_id", "day_of_week");

-- 4c. exam_schedules
ALTER TABLE "exam_schedules"
  ADD COLUMN IF NOT EXISTS "room_id" uuid;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'exam_schedules_room_school_fk'
  ) THEN
    ALTER TABLE "exam_schedules"
      ADD CONSTRAINT "exam_schedules_room_school_fk"
      FOREIGN KEY ("room_id", "school_id")
      REFERENCES "rooms"("id", "school_id")
      ON DELETE RESTRICT;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "exam_schedules_room_idx"
  ON "exam_schedules" ("room_id");

-- 5. Idempotent Canonicalized Backfill from Legacy sections.room_number
-- Canonicalization rule: code = UPPER(TRIM(room_number)), name = MIN(TRIM(room_number))
DO $$
DECLARE
  v_rooms_created integer := 0;
  v_sections_linked integer := 0;
BEGIN
  WITH legacy_rooms AS (
    SELECT
      s.school_id,
      UPPER(TRIM(s.room_number)) AS canonical_code,
      MIN(TRIM(s.room_number)) AS display_name
    FROM sections s
    WHERE s.room_number IS NOT NULL
      AND TRIM(s.room_number) <> ''
    GROUP BY s.school_id, UPPER(TRIM(s.room_number))
  ),
  inserted_rooms AS (
    INSERT INTO rooms (
      school_id,
      code,
      name,
      capacity,
      room_type,
      is_exam_usable,
      is_active
    )
    SELECT
      lr.school_id,
      lr.canonical_code,
      lr.display_name,
      30,
      'CLASSROOM'::room_type_enum,
      true,
      true
    FROM legacy_rooms lr
    ON CONFLICT (school_id, code) DO NOTHING
    RETURNING id
  )
  SELECT COUNT(*) INTO v_rooms_created FROM inserted_rooms;

  WITH linked_sections AS (
    UPDATE sections s
    SET
      room_id = r.id,
      updated_at = now()
    FROM rooms r
    WHERE s.school_id = r.school_id
      AND s.room_id IS NULL
      AND s.room_number IS NOT NULL
      AND TRIM(s.room_number) <> ''
      AND UPPER(TRIM(s.room_number)) = r.code
    RETURNING s.id
  )
  SELECT COUNT(*) INTO v_sections_linked FROM linked_sections;

  RAISE NOTICE '[0070_rooms_master] Backfill complete: % room(s) created, % section(s) linked.', v_rooms_created, v_sections_linked;
END $$;

COMMIT;
