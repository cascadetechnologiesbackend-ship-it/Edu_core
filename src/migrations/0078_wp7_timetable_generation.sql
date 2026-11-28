-- ─── Migration 0078: WP7 Automatic Class Timetable Generation ──────────────────
-- Enums: timetable_config_status, timetable_run_status
-- Alters: subjects, class_subjects (WP12c forward-ready columns),
--         timetable_periods (timetable_version, elective_block_group, partial unique index)
-- Tables: timetable_generation_configs, timetable_generation_runs
-- RLS: ENABLE + FORCE ROW LEVEL SECURITY on both new tables
-- ─────────────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "timetable_config_status" AS ENUM ('DRAFT', 'APPLIED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "timetable_run_status" AS ENUM (
    'QUEUED',
    'RUNNING',
    'DRAFT_READY',
    'FAILED',
    'PUBLISHED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ─── Forward-ready WP12c columns on subjects & class_subjects ─────────────────

ALTER TABLE "subjects"
  ADD COLUMN IF NOT EXISTS "required_lab_category" "lab_category_enum" NOT NULL DEFAULT 'NONE';

ALTER TABLE "class_subjects"
  ADD COLUMN IF NOT EXISTS "required_lab_category" "lab_category_enum" NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "elective_block_group" text;

-- ─── timetable_periods version & partial unique index ─────────────────────────

ALTER TABLE "timetable_periods"
  ADD COLUMN IF NOT EXISTS "timetable_version" integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "elective_block_group" text;

ALTER TABLE "timetable_periods"
  DROP CONSTRAINT IF EXISTS "timetable_periods_unique";

CREATE UNIQUE INDEX IF NOT EXISTS "timetable_periods_active_slot_subject_uidx"
  ON "timetable_periods" (
    "section_id",
    "day_of_week",
    "period_number",
    COALESCE("subject_id", '00000000-0000-0000-0000-000000000000'::uuid)
  )
  WHERE "is_active" = true;

-- ─── timetable_generation_configs ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "timetable_generation_configs" (
  "id"               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"        uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "academic_year_id" uuid NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "effective_from"   date NOT NULL,
  "weekdays"         jsonb NOT NULL DEFAULT '["MONDAY","TUESDAY","WEDNESDAY","THURSDAY","FRIDAY"]'::jsonb,
  "constraints"      jsonb NOT NULL DEFAULT '{}'::jsonb,
  "status"           "timetable_config_status" NOT NULL DEFAULT 'DRAFT',
  "created_by_id"    uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at"       timestamptz NOT NULL DEFAULT now(),
  "updated_at"       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "tt_gen_configs_school_year_idx"
  ON "timetable_generation_configs"("school_id", "academic_year_id");

-- ─── timetable_generation_runs ───────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "timetable_generation_runs" (
  "id"                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"         uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "config_id"         uuid NOT NULL REFERENCES "timetable_generation_configs"("id") ON DELETE CASCADE,
  "status"            "timetable_run_status" NOT NULL DEFAULT 'QUEUED',
  "quality_score"     numeric(5,4),
  "draft_slots"       jsonb NOT NULL DEFAULT '[]'::jsonb,
  "conflicts"         jsonb NOT NULL DEFAULT '{}'::jsonb,
  "timetable_version" integer NOT NULL DEFAULT 1,
  "generated_at"      timestamptz,
  "published_at"      timestamptz,
  "published_by_id"   uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at"        timestamptz NOT NULL DEFAULT now(),
  "updated_at"        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "tt_gen_runs_school_config_idx"
  ON "timetable_generation_runs"("school_id", "config_id");

CREATE INDEX IF NOT EXISTS "tt_gen_runs_school_status_idx"
  ON "timetable_generation_runs"("school_id", "status");

-- ─── RLS: timetable_generation_configs ────────────────────────────────────────

ALTER TABLE "timetable_generation_configs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "timetable_generation_configs" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tt_gen_configs_tenant_isolation" ON "timetable_generation_configs";
CREATE POLICY "tt_gen_configs_tenant_isolation"
  ON "timetable_generation_configs" FOR ALL
  USING (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  )
  WITH CHECK (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  );

-- ─── RLS: timetable_generation_runs ───────────────────────────────────────────

ALTER TABLE "timetable_generation_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "timetable_generation_runs" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tt_gen_runs_tenant_isolation" ON "timetable_generation_runs";
CREATE POLICY "tt_gen_runs_tenant_isolation"
  ON "timetable_generation_runs" FOR ALL
  USING (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  )
  WITH CHECK (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  );

-- ─── Role Grants ──────────────────────────────────────────────────────────────

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "timetable_generation_configs" TO schoolmitra_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "timetable_generation_runs" TO schoolmitra_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "timetable_generation_configs" TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "timetable_generation_runs" TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "timetable_generation_configs" TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "timetable_generation_runs" TO app_user;
  END IF;
END $$;
