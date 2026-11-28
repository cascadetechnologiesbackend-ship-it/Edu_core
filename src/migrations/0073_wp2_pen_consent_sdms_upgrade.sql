-- Migration 0073: WP2 Statutory Upgrade — Per-School PEN, MoE Annexure-1 APAAR Consent Ledger, Demographic Parity & SDMS Sync

BEGIN;

-- 1. Create new enums safely
DO $$ BEGIN
  CREATE TYPE pen_status AS ENUM ('MISSING', 'PENDING_SDMS_IMPORT', 'VERIFIED', 'DUPLICATE_FLAGGED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE apaar_consent_choice AS ENUM ('OPTION_A_CONSENT', 'OPTION_B_REFUSED', 'WITHDRAWN');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE guardian_relationship AS ENUM ('FATHER', 'MOTHER', 'LEGAL_GUARDIAN', 'SELF');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE guardian_id_type AS ENUM ('AADHAAR_MASKED', 'PAN', 'VOTER_ID', 'DRIVING_LICENCE', 'PASSPORT', 'OTHER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Upgrade apaar_id_status via atomic enum swap to prevent Postgres 55P04 inside Drizzle migration transactions
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_type WHERE typname = 'apaar_id_status'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    WHERE t.typname = 'apaar_id_status' AND e.enumlabel = 'PENDING_UDISE'
  ) THEN
    CREATE TYPE "apaar_id_status_v2" AS ENUM (
      'NOT_REQUESTED',
      'PENDING',
      'CONSENT_PENDING',
      'CONSENT_REFUSED',
      'DEMOGRAPHIC_MISMATCH',
      'PENDING_UDISE',
      'GENERATED',
      'MANUAL_OVERRIDE',
      'NOGEN',
      'WITHDRAWN',
      'FAILED'
    );

    ALTER TABLE "students"
      ALTER COLUMN "apaar_id_status" DROP DEFAULT,
      ALTER COLUMN "apaar_id_status" TYPE "apaar_id_status_v2"
      USING (
        CASE
          WHEN "apaar_id_status"::text = 'PENDING' THEN 'PENDING_UDISE'
          ELSE "apaar_id_status"::text
        END
      )::"apaar_id_status_v2",
      ALTER COLUMN "apaar_id_status" SET DEFAULT 'NOT_REQUESTED'::"apaar_id_status_v2";

    DROP TYPE "apaar_id_status";
    ALTER TYPE "apaar_id_status_v2" RENAME TO "apaar_id_status";
  END IF;
END $$;

-- 3. Replace global students_udise_pen_unique with per-school partial unique index on (school_id, pen_number)
DROP INDEX IF EXISTS "students_udise_pen_unique";

DO $$ BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'udise_pen'
  ) AND NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'students' AND column_name = 'pen_number'
  ) THEN
    ALTER TABLE "students" RENAME COLUMN "udise_pen" TO "pen_number";
  END IF;
END $$;

ALTER TABLE "students"
  ADD COLUMN IF NOT EXISTS "pen_number" text,
  ADD COLUMN IF NOT EXISTS "pen_status" pen_status NOT NULL DEFAULT 'MISSING',
  ADD COLUMN IF NOT EXISTS "state_student_code" text,
  ADD COLUMN IF NOT EXISTS "aadhaar_name_match" boolean,
  ADD COLUMN IF NOT EXISTS "aadhaar_dob_match" boolean,
  ADD COLUMN IF NOT EXISTS "aadhaar_gender_match" boolean,
  ADD COLUMN IF NOT EXISTS "udise_enrolled_under" text,
  ADD COLUMN IF NOT EXISTS "sdms_profile_sync_at" timestamptz;

UPDATE "students"
SET "pen_status" = 'VERIFIED'
WHERE "pen_number" IS NOT NULL AND "pen_status" = 'MISSING';

CREATE UNIQUE INDEX IF NOT EXISTS "students_school_pen_unique"
  ON "students" ("school_id", "pen_number")
  WHERE "pen_number" IS NOT NULL;

-- 4. Rename admission_applications.udise_pen -> pen_number
DO $$ BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'admission_applications' AND column_name = 'udise_pen'
  ) AND NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'admission_applications' AND column_name = 'pen_number'
  ) THEN
    ALTER TABLE "admission_applications" RENAME COLUMN "udise_pen" TO "pen_number";
  END IF;
END $$;

ALTER TABLE "admission_applications"
  ADD COLUMN IF NOT EXISTS "pen_number" text;

-- 5. Authoritative MoE Annexure-1 APAAR Consent Ledger
CREATE TABLE IF NOT EXISTS "apaar_consent_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "student_id" uuid NOT NULL REFERENCES "students"("id") ON DELETE RESTRICT,
  "academic_year_id" uuid NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "consent_choice" apaar_consent_choice NOT NULL,
  "third_party_services_opt_in" boolean NOT NULL DEFAULT false,
  "is_self_consent" boolean NOT NULL DEFAULT false,
  "consenting_guardian_name" text NOT NULL,
  "guardian_relationship" guardian_relationship NOT NULL,
  "guardian_id_type" guardian_id_type NOT NULL,
  "guardian_id_last4" text,
  "bilingual_language_code" text NOT NULL DEFAULT 'hi',
  "signed_at" date NOT NULL,
  "signed_place" text,
  "signed_document_s3_key" text,
  "recorded_by_user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "principal_verified_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "withdrawn_at" timestamptz,
  "withdrawal_reason" text,
  "dpo_notified_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "apaar_consent_records_school_student_choice_idx"
  ON "apaar_consent_records" ("school_id", "student_id", "consent_choice");

CREATE INDEX IF NOT EXISTS "apaar_consent_records_latest_idx"
  ON "apaar_consent_records" ("school_id", "student_id", "created_at" DESC, "id" DESC);

ALTER TABLE "apaar_consent_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "apaar_consent_records" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS apaar_consent_records_tenant_isolation ON "apaar_consent_records";
CREATE POLICY apaar_consent_records_tenant_isolation ON "apaar_consent_records"
  FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

DO $$
DECLARE
  app_role text;
BEGIN
  FOREACH app_role IN ARRAY ARRAY['schoolmitra_app', 'authenticated', 'app_user'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = app_role) THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE apaar_consent_records TO %I', app_role);
    END IF;
  END LOOP;
END $$;

COMMIT;
