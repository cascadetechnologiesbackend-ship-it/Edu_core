-- WP13: Admission Operations Completeness (Entrance Scores, Duplicate PEN Guard, RTE Seats, Public Form, Registration Fee)

-- 1. Enum additions (55P04-safe: no DML using 'REGISTRATION' in this migration)
ALTER TYPE "fee_head_type" ADD VALUE IF NOT EXISTS 'REGISTRATION';

DO $$ BEGIN
  CREATE TYPE "entrance_assessment_status" AS ENUM ('DRAFT', 'PUBLISHED', 'EVALUATED', 'MERIT_APPROVED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE "rte_verification_status" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

DO $$ BEGIN
  CREATE TYPE "registration_fee_status" AS ENUM ('NOT_REQUIRED', 'PENDING', 'PAID', 'WAIVED');
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- 2. Section RTE reserved seats + capacity check
ALTER TABLE "sections"
  ADD COLUMN IF NOT EXISTS "rte_reserved_seats" integer NOT NULL DEFAULT 0;

DO $$ BEGIN
  ALTER TABLE "sections"
    ADD CONSTRAINT "sections_rte_reserved_chk"
    CHECK ("rte_reserved_seats" >= 0 AND "rte_reserved_seats" <= "capacity");
EXCEPTION WHEN duplicate_object THEN null; END $$;

-- 3. Admission Applications extensions (zero duplicate is_rte_applicant / known_pen / known_apaar columns; fee_invoices.student_id remains NOT NULL)
ALTER TABLE "admission_applications"
  ADD COLUMN IF NOT EXISTS "guardian_mobile_hash" text,
  ADD COLUMN IF NOT EXISTS "rte_category" text,
  ADD COLUMN IF NOT EXISTS "rte_document_verified" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "rte_verification_status" "rte_verification_status" NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS "duplicate_override_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "duplicate_override_reason" text,
  ADD COLUMN IF NOT EXISTS "merit_rank" integer,
  ADD COLUMN IF NOT EXISTS "registration_fee_amount" numeric(12, 2),
  ADD COLUMN IF NOT EXISTS "registration_fee_status" "registration_fee_status" NOT NULL DEFAULT 'NOT_REQUIRED',
  ADD COLUMN IF NOT EXISTS "registration_fee_voucher_id" uuid REFERENCES "vouchers"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "registration_fee_paid_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "dpdp_consent_timestamp" timestamptz,
  ADD COLUMN IF NOT EXISTS "dpdp_consent_version" text,
  ADD COLUMN IF NOT EXISTS "dpdp_consent_meta" jsonb;

CREATE INDEX IF NOT EXISTS "admission_applications_guardian_mobile_hash_idx"
  ON "admission_applications" ("school_id", "guardian_mobile_hash");

-- 4. Entrance Assessments & Scores
CREATE TABLE IF NOT EXISTS "entrance_assessments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "academic_year_id" uuid NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "grade_level" "grade_level" NOT NULL,
  "title" text NOT NULL,
  "assessment_date" date NOT NULL,
  "max_score" numeric(6, 2) NOT NULL DEFAULT '100.00',
  "passing_score" numeric(6, 2) NOT NULL DEFAULT '35.00',
  "entrance_weight_pct" integer NOT NULL DEFAULT 70,
  "interview_weight_pct" integer NOT NULL DEFAULT 30,
  "merit_approved_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "merit_approved_at" timestamptz,
  "status" "entrance_assessment_status" NOT NULL DEFAULT 'DRAFT',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "entrance_assessments_school_year_grade_idx"
  ON "entrance_assessments" ("school_id", "academic_year_id", "grade_level");

CREATE TABLE IF NOT EXISTS "entrance_scores" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "assessment_id" uuid NOT NULL REFERENCES "entrance_assessments"("id") ON DELETE CASCADE,
  "application_id" uuid NOT NULL REFERENCES "admission_applications"("id") ON DELETE CASCADE,
  "raw_score" numeric(6, 2) NOT NULL DEFAULT '0.00',
  "interview_score" numeric(6, 2) NOT NULL DEFAULT '0.00',
  "total_score" numeric(6, 2) NOT NULL DEFAULT '0.00',
  "remarks" text,
  "evaluated_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "entrance_scores_assessment_application_uidx"
  ON "entrance_scores" ("assessment_id", "application_id");

-- 5. Explicit DB fallback table for public intake rate-limiting when Redis is unavailable
CREATE TABLE IF NOT EXISTS "public_intake_rate_limits" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "client_ip" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "public_intake_rate_limits_school_ip_idx"
  ON "public_intake_rate_limits" ("school_id", "client_ip", "created_at");

-- 6. Explicit ENABLE + FORCE ROW LEVEL SECURITY + tenant isolation policies + role grants
ALTER TABLE "entrance_assessments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "entrance_assessments" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_entrance_assessments" ON "entrance_assessments";
CREATE POLICY "tenant_isolation_entrance_assessments" ON "entrance_assessments"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

ALTER TABLE "entrance_scores" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "entrance_scores" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_entrance_scores" ON "entrance_scores";
CREATE POLICY "tenant_isolation_entrance_scores" ON "entrance_scores"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

ALTER TABLE "public_intake_rate_limits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public_intake_rate_limits" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_public_intake_rate_limits" ON "public_intake_rate_limits";
CREATE POLICY "tenant_isolation_public_intake_rate_limits" ON "public_intake_rate_limits"
  USING ("school_id" = current_setting('app.current_school_id', true)::uuid)
  WITH CHECK ("school_id" = current_setting('app.current_school_id', true)::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      entrance_assessments, entrance_scores, public_intake_rate_limits
    TO schoolmitra_app;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      entrance_assessments, entrance_scores, public_intake_rate_limits
    TO authenticated;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      entrance_assessments, entrance_scores, public_intake_rate_limits
    TO app_user;
  END IF;
END $$;
