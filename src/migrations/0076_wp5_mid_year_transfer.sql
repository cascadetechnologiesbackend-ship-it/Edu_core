-- Migration 0076: WP5 Mid-Year Admission Pathway, Inter-School Identity Transfer, Fee Proration & DPDP Cleanup

BEGIN;

-- 1. Create WP5 enumerations cleanly
DO $$ BEGIN
  CREATE TYPE previous_tc_verification_method AS ENUM (
    'UNVERIFIED',
    'SCHOOL_WEBSITE_PORTAL',
    'QR_VERIFIED',
    'BOARD_COUNTERSIGNED',
    'MANUAL_OVERRIDE'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE sdms_dropbox_status AS ENUM (
    'NOT_REQUIRED',
    'PENDING_PREVIOUS_SCHOOL_RELEASE',
    'READY_TO_IMPORT',
    'IMPORTED',
    'BLOCK_MIS_ESCALATED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE proration_mode AS ENUM (
    'NONE',
    'MONTHLY',
    'TERMWISE',
    'FULL_YEAR'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Extend admission_doc_type for prior school report card (no DML on 'PREVIOUS_REPORT_CARD' in this migration)
ALTER TYPE "admission_doc_type" ADD VALUE IF NOT EXISTS 'PREVIOUS_REPORT_CARD';

-- 3. Extend admission_applications (reuses existing known_pen_number & known_apaar_id from 0074)
ALTER TABLE "admission_applications"
  ADD COLUMN IF NOT EXISTS "is_mid_year" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "joining_date" date,
  ADD COLUMN IF NOT EXISTS "last_class_completed" grade_level,
  ADD COLUMN IF NOT EXISTS "previous_school_name" text,
  ADD COLUMN IF NOT EXISTS "previous_school_udise_code" text,
  ADD COLUMN IF NOT EXISTS "previous_school_tc_number" text,
  ADD COLUMN IF NOT EXISTS "previous_school_board" text,
  ADD COLUMN IF NOT EXISTS "previous_tc_portal_url" text,
  ADD COLUMN IF NOT EXISTS "previous_tc_verification_method" previous_tc_verification_method NOT NULL DEFAULT 'UNVERIFIED',
  ADD COLUMN IF NOT EXISTS "previous_school_working_days" integer,
  ADD COLUMN IF NOT EXISTS "previous_school_days_present" integer,
  ADD COLUMN IF NOT EXISTS "previous_marks_percentage" numeric(5, 2),
  ADD COLUMN IF NOT EXISTS "pending_dues_at_previous_school" numeric(12, 2),
  ADD COLUMN IF NOT EXISTS "tc_verified_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "tc_verified_by_id" uuid,
  ADD COLUMN IF NOT EXISTS "sdms_dropbox_status" sdms_dropbox_status NOT NULL DEFAULT 'NOT_REQUIRED';

CREATE INDEX IF NOT EXISTS "admission_applications_mid_year_idx"
  ON "admission_applications" ("school_id", "is_mid_year", "sdms_dropbox_status");

-- 4. DPDP Cleanup: Drop plaintext cwsn_impairment_code from students
-- (WP3/WP5 store clinical impairment details encrypted inside student_medical_records.disabilities_encrypted;
--  operational flags is_cwsn, cwsn_needs_scribe, cwsn_compensatory_minutes_per_hour, effective_from_date,
--  previous_school_days_present, and previous_school_working_days remain on students from 0074/0075.)
ALTER TABLE "students"
  DROP COLUMN IF EXISTS "cwsn_impairment_code";

-- 5. Fee Proration support on fee_heads & auditability on fee_invoices
ALTER TABLE "fee_heads"
  ADD COLUMN IF NOT EXISTS "proration_mode" proration_mode NOT NULL DEFAULT 'NONE';

ALTER TABLE "fee_invoices"
  ADD COLUMN IF NOT EXISTS "concession_details" jsonb;

COMMIT;
