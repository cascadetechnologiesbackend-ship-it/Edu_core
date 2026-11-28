-- WP12b: Report Card Templates, Board Registrations (LOC) & External Result Imports
-- Migration 0084

-- ─── Enums ────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "report_card_template_key" AS ENUM (
    'CBSE_9PT_COSCHOLASTIC',
    'ICSE_PERCENTAGE_PROJECT',
    'STATE_MARKS_DIVISION',
    'IGCSE_GRADES_COURSEWORK',
    'IB_CRITERION_DP',
    'PARAKH_HPC',
    'CUSTOM'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "board_registration_type" AS ENUM (
    'CLASS_9_11_REG',
    'CLASS_10_LOC',
    'CLASS_12_LOC',
    'CLASS_X_SECOND_BOARD',
    'CLASS_XII_SUPPLEMENTARY',
    'CHECKPOINT',
    'DP'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "board_registration_status" AS ENUM (
    'NOT_REGISTERED',
    'DATA_PREPARED',
    'SUBMITTED',
    'CONFIRMED',
    'WITHDRAWN'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "apaar_reporting_status" AS ENUM (
    'PROVIDED',
    'REFUSED',
    'NOGEN',
    'OPTIONAL_OMITTED'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "board_result_import_status" AS ENUM (
    'PARSED',
    'MAPPED',
    'COMMITTED',
    'FAILED'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- ─── report_card_templates ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "report_card_templates" (
  "id"             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"      uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "board"          "board" NOT NULL,
  "class_category" text NOT NULL,
  "template_key"   "report_card_template_key" NOT NULL,
  "layout_json"    jsonb NOT NULL DEFAULT '{}'::jsonb,
  "is_default"     boolean NOT NULL DEFAULT false,
  "created_at"     timestamptz NOT NULL DEFAULT now(),
  "updated_at"     timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "report_card_templates_default_uidx"
  ON "report_card_templates"("school_id", "board", "class_category")
  WHERE "is_default" = true;

CREATE INDEX IF NOT EXISTS "report_card_templates_school_idx"
  ON "report_card_templates"("school_id");

ALTER TABLE "report_card_setups"
  ADD COLUMN IF NOT EXISTS "template_id" uuid REFERENCES "report_card_templates"("id") ON DELETE SET NULL;

-- ─── board_registrations ──────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "board_registrations" (
  "id"                         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"                  uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "academic_year_id"           uuid NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "class_id"                   uuid NOT NULL REFERENCES "classes"("id") ON DELETE RESTRICT,
  "student_id"                 uuid NOT NULL REFERENCES "students"("id") ON DELETE RESTRICT,
  "board"                      "board" NOT NULL,
  "registration_type"          "board_registration_type" NOT NULL,
  "status"                     "board_registration_status" NOT NULL DEFAULT 'NOT_REGISTERED',
  "board_roll_number"          text,
  "pen_number_snapshot"        text,
  "apaar_reporting_status"     "apaar_reporting_status" NOT NULL DEFAULT 'OPTIONAL_OMITTED',
  "apaar_id_snapshot"          text,
  "attendance_percentage"      numeric(5,2) NOT NULL DEFAULT 0,
  "attendance_gate_passed"     boolean NOT NULL DEFAULT false,
  "condonation_ref"            text,
  "cwsn_exemption_required"    boolean NOT NULL DEFAULT false,
  "cwsn_portal_submission_ref" text,
  "aadhaar_name_parity_verified" boolean NOT NULL DEFAULT false,
  "submitted_at"               timestamptz,
  "export_s3_key"              text,
  "fee_voucher_id"             uuid REFERENCES "vouchers"("id") ON DELETE SET NULL,
  "created_at"                 timestamptz NOT NULL DEFAULT now(),
  "updated_at"                 timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "board_registrations_student_type_year_uidx"
  ON "board_registrations"("student_id", "registration_type", "academic_year_id");

CREATE UNIQUE INDEX IF NOT EXISTS "board_registrations_roll_uidx"
  ON "board_registrations"("school_id", "academic_year_id", "board", "registration_type", "board_roll_number")
  WHERE "board_roll_number" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "board_registrations_school_year_class_idx"
  ON "board_registrations"("school_id", "academic_year_id", "class_id");

-- ─── board_result_imports ─────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "board_result_imports" (
  "id"               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"        uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "academic_year_id" uuid NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "class_id"         uuid NOT NULL REFERENCES "classes"("id") ON DELETE RESTRICT,
  "import_batch_id"  text NOT NULL,
  "file_name"        text NOT NULL,
  "status"           "board_result_import_status" NOT NULL DEFAULT 'PARSED',
  "mapping"          jsonb NOT NULL DEFAULT '{}'::jsonb,
  "parsed_payload"   jsonb NOT NULL DEFAULT '[]'::jsonb,
  "error_log"        jsonb NOT NULL DEFAULT '[]'::jsonb,
  "committed_by_id"  uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "committed_at"     timestamptz,
  "created_at"       timestamptz NOT NULL DEFAULT now(),
  "updated_at"       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "board_result_imports_school_year_idx"
  ON "board_result_imports"("school_id", "academic_year_id");

-- ─── RLS: report_card_templates, board_registrations, board_result_imports ────

ALTER TABLE "report_card_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "report_card_templates" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "report_card_templates_tenant_isolation" ON "report_card_templates";
CREATE POLICY "report_card_templates_tenant_isolation"
  ON "report_card_templates" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "board_registrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "board_registrations" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "board_registrations_tenant_isolation" ON "board_registrations";
CREATE POLICY "board_registrations_tenant_isolation"
  ON "board_registrations" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "board_result_imports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "board_result_imports" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "board_result_imports_tenant_isolation" ON "board_result_imports";
CREATE POLICY "board_result_imports_tenant_isolation"
  ON "board_result_imports" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "report_card_templates", "board_registrations", "board_result_imports" TO schoolmitra_app;
EXCEPTION WHEN undefined_object THEN null;
END $$;
DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "report_card_templates", "board_registrations", "board_result_imports" TO authenticated;
EXCEPTION WHEN undefined_object THEN null;
END $$;
DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "report_card_templates", "board_registrations", "board_result_imports" TO app_user;
EXCEPTION WHEN undefined_object THEN null;
END $$;
