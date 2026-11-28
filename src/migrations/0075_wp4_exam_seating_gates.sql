-- Migration 0075: WP4 Exam Rooms, Seat Allocation, Hall Tickets, 75% Attendance & CWSN Gates

BEGIN;

-- 1. Extend role_name cleanly (no DML on 'EXAM_COORDINATOR' inside this migration)
ALTER TYPE "role_name" ADD VALUE IF NOT EXISTS 'EXAM_COORDINATOR';

-- 2. Create WP4 enumerations cleanly
DO $$ BEGIN
  CREATE TYPE exam_room_allocation_status AS ENUM ('DRAFT', 'PUBLISHED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE exam_invigilator_role AS ENUM ('CHIEF', 'ASSISTANT', 'SCRIBE_SUPERVISOR');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE admit_card_hold_category AS ENUM ('FEE_DUES', 'ATTENDANCE_BELOW_75', 'OTHER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE attendance_condonation_status AS ENUM ('NONE', 'SCHOOL_INTERNAL_APPROVED', 'BOARD_CONDONATION_REF_LOGGED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 3. Forward-readiness & operational CWSN flags on students (keep clinical disabilityPercentage in encrypted student_medical_records)
ALTER TABLE "students"
  ADD COLUMN IF NOT EXISTS "effective_from_date" date,
  ADD COLUMN IF NOT EXISTS "previous_school_days_present" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "previous_school_working_days" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "cwsn_needs_scribe" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "cwsn_compensatory_minutes_per_hour" integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "board_roll_number" text;

-- 4. Board flag on exams & 75% attendance settings on exam_admit_card_settings
ALTER TABLE "exams"
  ADD COLUMN IF NOT EXISTS "is_board_exam" boolean NOT NULL DEFAULT false;

ALTER TABLE "exam_admit_card_settings"
  ADD COLUMN IF NOT EXISTS "attendance_lock_mode" fee_lock_mode NOT NULL DEFAULT 'OFF',
  ADD COLUMN IF NOT EXISTS "min_attendance_pct" numeric(5, 2) NOT NULL DEFAULT 75.00,
  ADD COLUMN IF NOT EXISTS "exclude_held_from_seating" boolean NOT NULL DEFAULT false;

-- 5. Extend exam_admit_card_holds & migrate unique constraint to (exam_id, student_id, hold_category)
ALTER TABLE "exam_admit_card_holds"
  ADD COLUMN IF NOT EXISTS "hold_category" admit_card_hold_category NOT NULL DEFAULT 'FEE_DUES',
  ADD COLUMN IF NOT EXISTS "attendance_percentage" numeric(5, 2),
  ADD COLUMN IF NOT EXISTS "condonation_status" attendance_condonation_status NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "condonation_ref" text,
  ADD COLUMN IF NOT EXISTS "condonation_approved_by_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "condonation_reason" text;

-- Backfill existing legacy manual holds to OTHER unless reason references fees or attendance
UPDATE "exam_admit_card_holds"
SET "hold_category" = CASE
  WHEN "reason" ILIKE '%attendance%' OR "reason" ILIKE '%75%' THEN 'ATTENDANCE_BELOW_75'::admit_card_hold_category
  WHEN "reason" ILIKE '%fee%' OR "reason" ILIKE '%due%' THEN 'FEE_DUES'::admit_card_hold_category
  ELSE 'OTHER'::admit_card_hold_category
END
WHERE "hold_category" = 'FEE_DUES'::admit_card_hold_category
  AND "reason" NOT ILIKE '%fee%'
  AND "reason" NOT ILIKE '%due%';

ALTER TABLE "exam_admit_card_holds" DROP CONSTRAINT IF EXISTS "exam_admit_card_holds_unique";
DROP INDEX IF EXISTS "exam_admit_card_holds_unique";

DO $$ BEGIN
  ALTER TABLE "exam_admit_card_holds"
    ADD CONSTRAINT "exam_admit_card_holds_exam_student_category_unique"
    UNIQUE ("exam_id", "student_id", "hold_category");
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 6. Create exam_room_allocations
CREATE TABLE IF NOT EXISTS "exam_room_allocations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "exam_id" uuid NOT NULL REFERENCES "exams"("id") ON DELETE CASCADE,
  "schedule_id" uuid NOT NULL REFERENCES "exam_schedules"("id") ON DELETE CASCADE,
  "room_id" uuid NOT NULL REFERENCES "rooms"("id") ON DELETE RESTRICT,
  "capacity_override" integer,
  "seats_allocated" integer NOT NULL DEFAULT 0,
  "status" exam_room_allocation_status NOT NULL DEFAULT 'DRAFT',
  "version" integer NOT NULL DEFAULT 1,
  "is_current" boolean NOT NULL DEFAULT true,
  "allocated_by_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "allocated_at" timestamptz NOT NULL DEFAULT now(),
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "exam_room_allocations_room_school_fk"
    FOREIGN KEY ("room_id", "school_id") REFERENCES "rooms"("id", "school_id") ON DELETE RESTRICT,
  CONSTRAINT "exam_room_allocations_schedule_room_ver_unique"
    UNIQUE ("schedule_id", "room_id", "version")
);

CREATE INDEX IF NOT EXISTS "exam_room_allocations_schedule_idx"
  ON "exam_room_allocations" ("schedule_id");
CREATE INDEX IF NOT EXISTS "exam_room_allocations_exam_current_idx"
  ON "exam_room_allocations" ("exam_id", "is_current");
CREATE INDEX IF NOT EXISTS "exam_room_allocations_school_idx"
  ON "exam_room_allocations" ("school_id");

-- 7. Create exam_room_invigilators
CREATE TABLE IF NOT EXISTS "exam_room_invigilators" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "allocation_id" uuid NOT NULL REFERENCES "exam_room_allocations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "role" exam_invigilator_role NOT NULL DEFAULT 'ASSISTANT',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "exam_room_invigilators_alloc_user_unique"
    UNIQUE ("allocation_id", "user_id")
);

CREATE INDEX IF NOT EXISTS "exam_room_invigilators_school_alloc_idx"
  ON "exam_room_invigilators" ("school_id", "allocation_id");

-- 8. Create exam_seatings
CREATE TABLE IF NOT EXISTS "exam_seatings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "exam_id" uuid NOT NULL REFERENCES "exams"("id") ON DELETE CASCADE,
  "schedule_id" uuid NOT NULL REFERENCES "exam_schedules"("id") ON DELETE CASCADE,
  "room_id" uuid NOT NULL REFERENCES "rooms"("id") ON DELETE RESTRICT,
  "student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE RESTRICT,
  "seat_number" text NOT NULL,
  "hall_ticket_number" text NOT NULL,
  "requires_ground_floor" boolean NOT NULL DEFAULT false,
  "compensatory_minutes" integer NOT NULL DEFAULT 0,
  "cwsn_accommodation_note" text,
  "version" integer NOT NULL DEFAULT 1,
  "is_current" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "exam_seatings_room_school_fk"
    FOREIGN KEY ("room_id", "school_id") REFERENCES "rooms"("id", "school_id") ON DELETE RESTRICT,
  CONSTRAINT "exam_seatings_schedule_student_version_unique"
    UNIQUE ("schedule_id", "student_id", "version")
);

CREATE INDEX IF NOT EXISTS "exam_seatings_schedule_room_idx"
  ON "exam_seatings" ("schedule_id", "room_id");
CREATE INDEX IF NOT EXISTS "exam_seatings_school_exam_student_current_idx"
  ON "exam_seatings" ("school_id", "exam_id", "student_id", "is_current");

-- 9. Create hall_ticket_jobs
CREATE TABLE IF NOT EXISTS "hall_ticket_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "exam_id" uuid NOT NULL REFERENCES "exams"("id") ON DELETE RESTRICT,
  "class_id" uuid NOT NULL REFERENCES "classes"("id") ON DELETE RESTRICT,
  "status" report_card_job_status NOT NULL DEFAULT 'QUEUED',
  "requested_by_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "total_students" integer NOT NULL DEFAULT 0,
  "processed_count" integer NOT NULL DEFAULT 0,
  "failed_count" integer NOT NULL DEFAULT 0,
  "error_log" jsonb,
  "zip_s3_key" text,
  "started_at" timestamptz,
  "completed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "hall_ticket_jobs_school_exam_class_idx"
  ON "hall_ticket_jobs" ("school_id", "exam_id", "class_id");

-- 10. Enable & Force Row-Level Security + tenant policies & grants on all 4 WP4 tables
ALTER TABLE "exam_room_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "exam_room_allocations" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "exam_room_allocations_tenant_isolation" ON "exam_room_allocations";
CREATE POLICY "exam_room_allocations_tenant_isolation"
  ON "exam_room_allocations" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "exam_room_invigilators" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "exam_room_invigilators" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "exam_room_invigilators_tenant_isolation" ON "exam_room_invigilators";
CREATE POLICY "exam_room_invigilators_tenant_isolation"
  ON "exam_room_invigilators" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "exam_seatings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "exam_seatings" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "exam_seatings_tenant_isolation" ON "exam_seatings";
CREATE POLICY "exam_seatings_tenant_isolation"
  ON "exam_seatings" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "hall_ticket_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hall_ticket_jobs" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "hall_ticket_jobs_tenant_isolation" ON "hall_ticket_jobs";
CREATE POLICY "hall_ticket_jobs_tenant_isolation"
  ON "hall_ticket_jobs" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

DO $$
DECLARE
  tbl text;
  app_role text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['exam_room_allocations', 'exam_room_invigilators', 'exam_seatings', 'hall_ticket_jobs'] LOOP
    FOREACH app_role IN ARRAY ARRAY['schoolmitra_app', 'authenticated', 'app_user'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO %I', tbl, app_role);
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
