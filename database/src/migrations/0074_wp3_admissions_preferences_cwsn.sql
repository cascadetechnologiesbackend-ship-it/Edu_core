-- Migration 0074: WP3 Admissions Preferences, CWSN Intake, Duplicate-PEN Consolidation & Waitlist Indexes

BEGIN;

-- 1. Create initial APAAR consent choice enum for admission intake disclosure
DO $$ BEGIN
  CREATE TYPE initial_apaar_consent_choice AS ENUM (
    'UNDECIDED',
    'OPTION_A_CONSENT',
    'OPTION_B_REFUSED'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Extend admission_doc_type cleanly without affecting DML
ALTER TYPE "admission_doc_type" ADD VALUE IF NOT EXISTS 'APAAR_CONSENT_FORM';

-- 3. Consolidate 0071/0073 pen_number & apaar_id on admission_applications -> known_pen_number & known_apaar_id
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'admission_applications' AND column_name = 'pen_number'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'admission_applications' AND column_name = 'known_pen_number'
  ) THEN
    ALTER TABLE "admission_applications" RENAME COLUMN "pen_number" TO "known_pen_number";
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'admission_applications' AND column_name = 'apaar_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'admission_applications' AND column_name = 'known_apaar_id'
  ) THEN
    ALTER TABLE "admission_applications" RENAME COLUMN "apaar_id" TO "known_apaar_id";
  END IF;
END $$;

-- 4. Add WP3 intake preference, entrance/interview score, UDISE+ demographics, CWSN, and early APAAR disclosure columns
ALTER TABLE "admission_applications"
  ADD COLUMN IF NOT EXISTS "preferred_class_id" uuid REFERENCES "classes"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "preferred_section_id" uuid REFERENCES "sections"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "entrance_score" numeric(6, 2),
  ADD COLUMN IF NOT EXISTS "interview_score" numeric(6, 2),
  ADD COLUMN IF NOT EXISTS "known_pen_number" text,
  ADD COLUMN IF NOT EXISTS "known_apaar_id" text,
  ADD COLUMN IF NOT EXISTS "initial_apaar_consent_choice" initial_apaar_consent_choice NOT NULL DEFAULT 'UNDECIDED',
  ADD COLUMN IF NOT EXISTS "udise_social_category" text,
  ADD COLUMN IF NOT EXISTS "mother_tongue" text,
  ADD COLUMN IF NOT EXISTS "is_cwsn" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "cwsn_impairment_code" text;

CREATE INDEX IF NOT EXISTS "admission_applications_pref_class_idx"
  ON "admission_applications" ("school_id", "preferred_class_id");

CREATE INDEX IF NOT EXISTS "admission_applications_pref_sec_idx"
  ON "admission_applications" ("school_id", "preferred_section_id");

-- 5. Add non-clinical CWSN flags on students for post-enrollment verification and WP4 exam accommodation
ALTER TABLE "students"
  ADD COLUMN IF NOT EXISTS "is_cwsn" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "cwsn_impairment_code" text;

-- 6. Add composite index for daily waitlist automation scans
CREATE INDEX IF NOT EXISTS "waitlist_school_year_grade_active_offer_idx"
  ON "waitlist" ("school_id", "academic_year_id", "grade_applied_for", "is_active", "offered_at", "offer_expires_at");

COMMIT;
