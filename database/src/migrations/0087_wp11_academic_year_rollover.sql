-- WP11: Academic Year Rollover Console & Orchestrator

-- 1. Enums
DO $$ BEGIN
  CREATE TYPE "rollover_run_status" AS ENUM (
    'NOT_STARTED',
    'READY_CHECK',
    'DRAFT_CONFIGURED',
    'DRY_RUN_DONE',
    'APPROVED',
    'EXECUTING',
    'STEP_FAILED',
    'COMPLETED',
    'ROLLED_BACK',
    'CANCELLED'
  );
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE "udise_progression_status" AS ENUM (
    'PROMOTED_BY_EXAM',
    'NOT_PROMOTED_REPEATER',
    'PROMOTED_WITHOUT_EXAM',
    'NOT_PROMOTED_ABSENCE',
    'NOT_PROMOTED_COMPARTMENT',
    'PROMOTED_PROVISIONALLY_COMPARTMENT',
    'DISCONTINUED_BEFORE_EXAM',
    'REPEATER_BY_CHOICE',
    'LEFT_WITH_TC'
  );
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- 2. Alter student_class_history with UDISE+ progression metrics & exact bounds (0..300)
ALTER TABLE "student_class_history"
  ADD COLUMN IF NOT EXISTS "udise_progression_status" "udise_progression_status",
  ADD COLUMN IF NOT EXISTS "attendance_days_in_session" integer,
  ADD COLUMN IF NOT EXISTS "final_marks_percentage" numeric(5, 2);

DO $$ BEGIN
  ALTER TABLE "student_class_history"
    ADD CONSTRAINT "student_class_history_attendance_days_chk"
    CHECK ("attendance_days_in_session" IS NULL OR ("attendance_days_in_session" BETWEEN 0 AND 300));
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  ALTER TABLE "student_class_history"
    ADD CONSTRAINT "student_class_history_final_marks_pct_chk"
    CHECK ("final_marks_percentage" IS NULL OR ("final_marks_percentage" >= 0 AND "final_marks_percentage" <= 100));
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- 3. Rollover Runs (to_year_id nullable until CREATE_YEAR; partial unique active run per from_year_id)
CREATE TABLE IF NOT EXISTS "rollover_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "from_year_id" uuid NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "to_year_id" uuid REFERENCES "academic_years"("id") ON DELETE SET NULL,
  "status" "rollover_run_status" NOT NULL DEFAULT 'NOT_STARTED',
  "config" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "steps" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "id_map_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "dry_run_diff" jsonb,
  "udise_progression_export_s3_key" text,
  "approved_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_at" timestamptz,
  "executed_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "rollover_runs_school_from_active_uidx"
  ON "rollover_runs" ("school_id", "from_year_id")
  WHERE "status" NOT IN ('CANCELLED', 'ROLLED_BACK');

-- 4. Rollover Student Decisions + Pre-Mutation Rollback Snapshot
CREATE TABLE IF NOT EXISTS "rollover_student_decisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "run_id" uuid NOT NULL REFERENCES "rollover_runs"("id") ON DELETE CASCADE,
  "student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE RESTRICT,
  "udise_progression_code" text NOT NULL DEFAULT 'PROMOTED',
  "udise_progression_status" "udise_progression_status" NOT NULL DEFAULT 'PROMOTED_BY_EXAM',
  "target_class_id" uuid REFERENCES "classes"("id") ON DELETE SET NULL,
  "target_section_id" uuid REFERENCES "sections"("id") ON DELETE SET NULL,
  "target_stream_id" uuid REFERENCES "streams"("id") ON DELETE SET NULL,
  "attendance_days_in_session" integer,
  "final_marks_percentage" numeric(5, 2),
  "is_graduating" boolean NOT NULL DEFAULT false,
  "previous_class_id" uuid,
  "previous_section_id" uuid,
  "previous_stream_id" uuid,
  "previous_roll_number" text,
  "previous_status" boolean,
  "previous_effective_from_date" date,
  "override_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "override_reason" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "rollover_student_decisions_days_chk"
    CHECK ("attendance_days_in_session" IS NULL OR ("attendance_days_in_session" BETWEEN 0 AND 300)),
  CONSTRAINT "rollover_student_decisions_marks_chk"
    CHECK ("final_marks_percentage" IS NULL OR ("final_marks_percentage" >= 0 AND "final_marks_percentage" <= 100))
);

CREATE UNIQUE INDEX IF NOT EXISTS "rollover_student_decisions_run_student_uidx"
  ON "rollover_student_decisions" ("run_id", "student_id");

-- 5. Explicit ENABLE + FORCE ROW LEVEL SECURITY + tenant policies + role grants
ALTER TABLE "rollover_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rollover_runs" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_rollover_runs" ON "rollover_runs";
CREATE POLICY "tenant_isolation_rollover_runs" ON "rollover_runs"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

ALTER TABLE "rollover_student_decisions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rollover_student_decisions" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_rollover_student_decisions" ON "rollover_student_decisions";
CREATE POLICY "tenant_isolation_rollover_student_decisions" ON "rollover_student_decisions"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      rollover_runs, rollover_student_decisions
    TO schoolmitra_app;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      rollover_runs, rollover_student_decisions
    TO authenticated;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      rollover_runs, rollover_student_decisions
    TO app_user;
  END IF;
END $$;
