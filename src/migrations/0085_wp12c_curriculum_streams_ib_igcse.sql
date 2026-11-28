-- WP12c: Curriculum, Languages, Streams, Vocational/CWSN Facilities, IB & IGCSE Extensions

-- 1. Enums
DO $$ BEGIN
  CREATE TYPE "language_role" AS ENUM ('FIRST', 'SECOND', 'THIRD', 'ELECTIVE', 'NONE');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE "ib_planner_status" AS ENUM ('DRAFT', 'COLLABORATED', 'REFLECTED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE "dp_core_component" AS ENUM ('TOK', 'EE', 'CAS');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE "myp_criterion_code" AS ENUM ('A', 'B', 'C', 'D');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- 2. Create curriculum_mappings and streams BEFORE altering syllabus_topics / students / fee_structures
CREATE TABLE IF NOT EXISTS "curriculum_mappings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "board" "board" NOT NULL,
  "grade_level" integer NOT NULL,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE RESTRICT,
  "external_code" text NOT NULL,
  "title" text NOT NULL,
  "textbook" text,
  "edition" text,
  "learning_outcomes" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "competency_tags" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "curriculum_mappings_school_board_grade_idx"
  ON "curriculum_mappings" ("school_id", "board", "grade_level");

CREATE TABLE IF NOT EXISTS "streams" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "code" text NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "eligibility_rules_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "streams_school_code_uidx"
  ON "streams" ("school_id", "code");

CREATE TABLE IF NOT EXISTS "stream_subjects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "stream_id" uuid NOT NULL REFERENCES "streams"("id") ON DELETE CASCADE,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE RESTRICT,
  "is_core" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "stream_subjects_stream_subject_uidx"
  ON "stream_subjects" ("stream_id", "subject_id");

-- 3. Alter existing tables (reusing class_subjects.elective_block_group from WP7 0078)
ALTER TABLE "class_subjects"
  ADD COLUMN IF NOT EXISTS "language_role" "language_role" NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "medium" text;

ALTER TABLE "sections"
  ADD COLUMN IF NOT EXISTS "medium" text;

ALTER TABLE "syllabus_topics"
  ADD COLUMN IF NOT EXISTS "curriculum_mapping_id" uuid REFERENCES "curriculum_mappings"("id") ON DELETE SET NULL;

ALTER TABLE "students"
  ADD COLUMN IF NOT EXISTS "stream_id" uuid REFERENCES "streams"("id") ON DELETE SET NULL;

ALTER TABLE "fee_structures"
  ADD COLUMN IF NOT EXISTS "stream_id" uuid REFERENCES "streams"("id") ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "fee_structures_stream_idx"
  ON "fee_structures" ("stream_id");

-- 4. Access-restricted SDMS Facility, CWSN, Screening & Vocational table
CREATE TABLE IF NOT EXISTS "student_sdms_facilities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "cwsn_impairment_code" text,
  "disability_percentage" integer,
  "sld_screened" boolean NOT NULL DEFAULT false,
  "asd_screened" boolean NOT NULL DEFAULT false,
  "adhd_screened" boolean NOT NULL DEFAULT false,
  "gifted_identified" boolean NOT NULL DEFAULT false,
  "ncc_scout_participated" boolean NOT NULL DEFAULT false,
  "vocational_trade_sector" text,
  "vocational_job_role" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "student_sdms_facilities_disability_pct_chk"
    CHECK ("disability_percentage" IS NULL OR ("disability_percentage" >= 0 AND "disability_percentage" <= 100))
);

CREATE UNIQUE INDEX IF NOT EXISTS "student_sdms_facilities_school_student_uidx"
  ON "student_sdms_facilities" ("school_id", "student_id");

-- 5. IB & IGCSE & Co-curricular scale tables
CREATE TABLE IF NOT EXISTS "ib_unit_planners" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "class_id" uuid NOT NULL REFERENCES "classes"("id") ON DELETE RESTRICT,
  "subject_id" uuid NOT NULL REFERENCES "subjects"("id") ON DELETE RESTRICT,
  "teacher_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "statement_of_inquiry" text NOT NULL,
  "key_concepts" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "related_concepts" text,
  "global_context" text,
  "atl_skills" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "learning_outcomes" text,
  "resources" text,
  "status" "ib_planner_status" NOT NULL DEFAULT 'DRAFT',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "ib_unit_planners_school_class_subject_idx"
  ON "ib_unit_planners" ("school_id", "class_id", "subject_id");

CREATE TABLE IF NOT EXISTS "dp_core_tracker" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE CASCADE,
  "component" "dp_core_component" NOT NULL,
  "progress_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "supervisor_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'IN_PROGRESS',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "dp_core_tracker_school_student_component_uidx"
  ON "dp_core_tracker" ("school_id", "student_id", "component");

CREATE TABLE IF NOT EXISTS "myp_criterion_scores" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "mark_entry_id" uuid NOT NULL REFERENCES "mark_entries"("id") ON DELETE CASCADE,
  "criterion" "myp_criterion_code" NOT NULL,
  "level" integer NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "myp_criterion_scores_level_chk" CHECK ("level" BETWEEN 0 AND 8)
);

CREATE UNIQUE INDEX IF NOT EXISTS "myp_criterion_scores_entry_criterion_uidx"
  ON "myp_criterion_scores" ("mark_entry_id", "criterion");

CREATE TABLE IF NOT EXISTS "cocurricular_area_scales" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "area_id" uuid NOT NULL REFERENCES "cocurricular_areas"("id") ON DELETE CASCADE,
  "board" "board" NOT NULL,
  "scale_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "cocurricular_area_scales_school_area_board_uidx"
  ON "cocurricular_area_scales" ("school_id", "area_id", "board");

-- 6. ENABLE + FORCE ROW LEVEL SECURITY + tenant policies + role grants
ALTER TABLE "curriculum_mappings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "curriculum_mappings" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_curriculum_mappings" ON "curriculum_mappings";
CREATE POLICY "tenant_isolation_curriculum_mappings" ON "curriculum_mappings"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

ALTER TABLE "streams" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "streams" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_streams" ON "streams";
CREATE POLICY "tenant_isolation_streams" ON "streams"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

ALTER TABLE "stream_subjects" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stream_subjects" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_stream_subjects" ON "stream_subjects";
CREATE POLICY "tenant_isolation_stream_subjects" ON "stream_subjects"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

ALTER TABLE "student_sdms_facilities" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "student_sdms_facilities" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_student_sdms_facilities" ON "student_sdms_facilities";
CREATE POLICY "tenant_isolation_student_sdms_facilities" ON "student_sdms_facilities"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

ALTER TABLE "ib_unit_planners" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ib_unit_planners" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_ib_unit_planners" ON "ib_unit_planners";
CREATE POLICY "tenant_isolation_ib_unit_planners" ON "ib_unit_planners"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

ALTER TABLE "dp_core_tracker" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "dp_core_tracker" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_dp_core_tracker" ON "dp_core_tracker";
CREATE POLICY "tenant_isolation_dp_core_tracker" ON "dp_core_tracker"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

ALTER TABLE "myp_criterion_scores" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "myp_criterion_scores" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_myp_criterion_scores" ON "myp_criterion_scores";
CREATE POLICY "tenant_isolation_myp_criterion_scores" ON "myp_criterion_scores"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

ALTER TABLE "cocurricular_area_scales" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cocurricular_area_scales" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_cocurricular_area_scales" ON "cocurricular_area_scales";
CREATE POLICY "tenant_isolation_cocurricular_area_scales" ON "cocurricular_area_scales"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      curriculum_mappings, streams, stream_subjects, student_sdms_facilities,
      ib_unit_planners, dp_core_tracker, myp_criterion_scores, cocurricular_area_scales
    TO schoolmitra_app;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      curriculum_mappings, streams, stream_subjects, student_sdms_facilities,
      ib_unit_planners, dp_core_tracker, myp_criterion_scores, cocurricular_area_scales
    TO authenticated;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      curriculum_mappings, streams, stream_subjects, student_sdms_facilities,
      ib_unit_planners, dp_core_tracker, myp_criterion_scores, cocurricular_area_scales
    TO app_user;
  END IF;
END $$;
