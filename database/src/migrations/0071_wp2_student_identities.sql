-- Migration 0071: WP2 Student Identities (Roll Number Batches, Student ID, UDISE+ PEN, APAAR & Parental Consent)

BEGIN;

-- 1. Enums
DO $$ BEGIN
  CREATE TYPE roll_number_status AS ENUM ('PROVISIONAL', 'FINAL');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE roll_number_policy AS ENUM ('ALPHABETICAL_APPEND', 'ALPHABETICAL_RENUMBER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE roll_batch_status AS ENUM ('DRAFT', 'APPROVED', 'COMMITTED', 'CANCELLED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE apaar_id_status AS ENUM ('NOT_REQUESTED', 'PENDING', 'GENERATED', 'FAILED', 'MANUAL_OVERRIDE');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE apaar_consent_status AS ENUM ('NOT_COLLECTED', 'GRANTED', 'OPTED_OUT');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Extend students with institutional ID, UDISE+ PEN, roll status, APAAR lifecycle, and explicit parental consent
ALTER TABLE "students"
  ADD COLUMN IF NOT EXISTS "student_identifier" text,
  ADD COLUMN IF NOT EXISTS "udise_pen" text,
  ADD COLUMN IF NOT EXISTS "roll_number_status" roll_number_status NOT NULL DEFAULT 'PROVISIONAL',
  ADD COLUMN IF NOT EXISTS "apaar_id_status" apaar_id_status NOT NULL DEFAULT 'NOT_REQUESTED',
  ADD COLUMN IF NOT EXISTS "apaar_consent_status" apaar_consent_status NOT NULL DEFAULT 'NOT_COLLECTED',
  ADD COLUMN IF NOT EXISTS "apaar_consent_date" timestamptz,
  ADD COLUMN IF NOT EXISTS "apaar_requested_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "apaar_requested_by_id" uuid,
  ADD COLUMN IF NOT EXISTS "apaar_verified_by_id" uuid,
  ADD COLUMN IF NOT EXISTS "apaar_notes" text;

CREATE UNIQUE INDEX IF NOT EXISTS "students_school_student_identifier_unique"
  ON "students" ("school_id", "student_identifier")
  WHERE "student_identifier" IS NOT NULL;

-- Global unique index per Indian UDISE+ PEN spec (caught & mapped cleanly to UDISE_PEN_EXISTS without cross-tenant leak)
CREATE UNIQUE INDEX IF NOT EXISTS "students_udise_pen_unique"
  ON "students" ("udise_pen")
  WHERE "udise_pen" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "students_school_apaar_idx"
  ON "students" ("school_id", "apaar_id");

-- 3. Keep student_class_history_unique intact; add append-only notes column for roll finalization audit notes
ALTER TABLE "student_class_history"
  ADD COLUMN IF NOT EXISTS "notes" text;

-- 4. Mid-year transfer carryover columns on admission_applications
ALTER TABLE "admission_applications"
  ADD COLUMN IF NOT EXISTS "is_transfer_student" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "udise_pen" text,
  ADD COLUMN IF NOT EXISTS "apaar_id" text;

-- 5. Roll Number Batches Table with Partial Unique Index + RLS + Grants
CREATE TABLE IF NOT EXISTS "roll_number_batches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "academic_year_id" uuid NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "class_id" uuid NOT NULL REFERENCES "classes"("id") ON DELETE RESTRICT,
  "section_id" uuid NOT NULL REFERENCES "sections"("id") ON DELETE RESTRICT,
  "cutoff_date" date NOT NULL,
  "policy" roll_number_policy NOT NULL,
  "status" roll_batch_status NOT NULL DEFAULT 'DRAFT',
  "preview_hash" text NOT NULL,
  "assignments" jsonb NOT NULL,
  "requested_by_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "approved_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "committed_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "committed_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "roll_number_batches_active_unique"
  ON "roll_number_batches" ("school_id", "academic_year_id", "section_id")
  WHERE "status" IN ('DRAFT', 'APPROVED');

CREATE INDEX IF NOT EXISTS "roll_number_batches_lookup_idx"
  ON "roll_number_batches" ("school_id", "academic_year_id", "section_id", "cutoff_date");

ALTER TABLE "roll_number_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "roll_number_batches" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS roll_number_batches_tenant_isolation ON "roll_number_batches";
CREATE POLICY roll_number_batches_tenant_isolation ON "roll_number_batches"
  FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

DO $$
DECLARE
  app_role text;
BEGIN
  FOREACH app_role IN ARRAY ARRAY['schoolmitra_app', 'authenticated', 'app_user'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE roll_number_batches TO %I', app_role);
    END IF;
  END LOOP;
END $$;

COMMIT;
