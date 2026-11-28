-- ─── Migration 0077: WP6 Student Exit, Transfer Certificate, Public Verification ─
-- Enums: exit_type, exit_request_status, tc_dues_policy, tc_promotion_status,
--        tc_conduct_grade
-- Tables: student_exit_requests, scholar_register_entries,
--         transfer_certificates, tc_verification_lookups
-- RLS: ENABLE + FORCE on all 3 tenant tables
-- ─────────────────────────────────────────────────────────────────────────────────

-- ─── Enums ────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "exit_type" AS ENUM (
    'TRANSFER',
    'GRADUATION',
    'DROPOUT',
    'DECEASED',
    'EXPULSION'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "exit_request_status" AS ENUM (
    'DRAFT',
    'FEES_CHECKED',
    'TC_PREPARED',
    'TC_ISSUED',
    'CANCELLED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "tc_dues_policy" AS ENUM (
    'STATUTORY_NON_BLOCKING',
    'HARD_BLOCK'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "tc_promotion_status" AS ENUM (
    'PROMOTED',
    'DETAINED',
    'COMPLETING'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "tc_conduct_grade" AS ENUM (
    'A',
    'B',
    'C',
    'D'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ─── student_exit_requests ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "student_exit_requests" (
  "id"                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"              uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "student_id"             uuid NOT NULL REFERENCES "students"("id") ON DELETE RESTRICT,
  "academic_year_id"       uuid REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "exit_type"              "exit_type" NOT NULL,
  "requested_date"         date NOT NULL DEFAULT CURRENT_DATE,
  "effective_leaving_date" date NOT NULL,
  "reason"                 text NOT NULL,
  "tc_dues_policy"         "tc_dues_policy" NOT NULL DEFAULT 'STATUTORY_NON_BLOCKING',
  "outstanding_fees_paise" bigint NOT NULL DEFAULT 0,
  "fee_cap_applied"        boolean NOT NULL DEFAULT false,
  "prepared_by_id"         uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "checked_by_id"          uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "status"                 "exit_request_status" NOT NULL DEFAULT 'DRAFT',
  "scholar_register_entry_id" uuid,
  "library_noc"            boolean NOT NULL DEFAULT false,
  "transport_noc"          boolean NOT NULL DEFAULT false,
  "hostel_noc"             boolean NOT NULL DEFAULT false,
  "cancelled_by_id"        uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "cancelled_at"           timestamptz,
  "cancellation_reason"    text,
  "created_at"             timestamptz NOT NULL DEFAULT now(),
  "updated_at"             timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "exit_requests_student_status_idx"
  ON "student_exit_requests"("school_id", "student_id", "status");

CREATE INDEX IF NOT EXISTS "exit_requests_school_idx"
  ON "student_exit_requests"("school_id");

-- ─── scholar_register_entries ─────────────────────────────────────────────────
-- 23-field statutory scholar register (Govt of India format)
-- PII fields encrypted at application layer

CREATE TABLE IF NOT EXISTS "scholar_register_entries" (
  "id"                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"               uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "student_id"              uuid NOT NULL REFERENCES "students"("id") ON DELETE RESTRICT,
  -- Serial register (school-scoped counter via school_counters)
  "serial_number"           integer NOT NULL,
  -- Admission fields
  "admission_date"          date NOT NULL,
  "class_at_admission"      text NOT NULL,
  -- Personal fields (PII — application-layer AES-256 encryption)
  "name_encrypted"          text NOT NULL,
  "father_name_encrypted"   text,
  "mother_name_encrypted"   text,
  "date_of_birth"           date NOT NULL,
  "gender"                  text NOT NULL,
  "category"                text,
  "religion"                text,
  "mother_tongue"           text,
  "nationality"             text NOT NULL DEFAULT 'Indian',
  -- Identity
  "pen_number"              text,
  "aadhaar_last4"           text,
  "udise_social_category"   text,
  -- Academic (per-year progression as JSONB array)
  "classes_attended"        jsonb NOT NULL DEFAULT '[]'::jsonb,
  "promoted_to_class"       text,
  "last_class_attended"     text,
  -- Exit fields (populated on TC issuance)
  "leaving_date"            date,
  "leaving_reason"          text,
  "leaving_class"           text,
  "leaving_remarks"         text,
  "conduct_remarks"         text,
  "created_at"              timestamptz NOT NULL DEFAULT now(),
  "updated_at"              timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "scholar_register_student_unique"
  ON "scholar_register_entries"("school_id", "student_id");

CREATE INDEX IF NOT EXISTS "scholar_register_school_idx"
  ON "scholar_register_entries"("school_id");

-- ─── transfer_certificates ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "transfer_certificates" (
  "id"                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"                   uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "student_id"                  uuid NOT NULL REFERENCES "students"("id") ON DELETE RESTRICT,
  "exit_request_id"             uuid NOT NULL REFERENCES "student_exit_requests"("id") ON DELETE RESTRICT,
  "tc_number"                   text NOT NULL,
  -- 32-char HMAC-SHA256 hex for QR scan verification
  "verification_hash"           text NOT NULL,
  "issue_date"                  date NOT NULL DEFAULT CURRENT_DATE,
  "academic_year"               text NOT NULL,
  "class_at_leaving"            text NOT NULL,
  "section_at_leaving"          text,
  -- 23 TC statutory fields
  "conduct_grade"               "tc_conduct_grade",
  "attendance_working_days"     integer,
  "attendance_present_days"     integer,
  "promotion_status"            "tc_promotion_status",
  "fees_paid_up_to_date"        date,
  "dues_cleared"                boolean NOT NULL DEFAULT false,
  "tc_dues_policy_note"         text,
  -- WP12a fields — "UNKNOWN" if board_profiles not yet configured
  "board_affiliation_code"      text NOT NULL DEFAULT 'UNKNOWN',
  "udise_school_code"           text NOT NULL DEFAULT 'UNKNOWN',
  -- Maker-checker + principal
  "prepared_by_id"              uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "checked_by_id"               uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "issued_by_principal_id"      uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  -- Duplicate handling
  "is_duplicate"                boolean NOT NULL DEFAULT false,
  "original_tc_id"              uuid REFERENCES "transfer_certificates"("id") ON DELETE RESTRICT,
  -- PDF generation
  "pdf_s3_key"                  text,
  "pdf_generated_at"            timestamptz,
  -- Revocation
  "is_revoked"                  boolean NOT NULL DEFAULT false,
  "revoked_at"                  timestamptz,
  "revocation_reason"           text,
  "revoked_by_id"               uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  -- Public portal
  "public_verification_enabled" boolean NOT NULL DEFAULT true,
  "created_at"                  timestamptz NOT NULL DEFAULT now(),
  "updated_at"                  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "tc_verification_hash_idx"
  ON "transfer_certificates"("verification_hash");

CREATE UNIQUE INDEX IF NOT EXISTS "tc_number_school_unique"
  ON "transfer_certificates"("school_id", "tc_number");

CREATE INDEX IF NOT EXISTS "transfer_certificates_school_idx"
  ON "transfer_certificates"("school_id", "student_id");

CREATE INDEX IF NOT EXISTS "transfer_certificates_exit_request_idx"
  ON "transfer_certificates"("exit_request_id");

-- ─── tc_verification_lookups (platform-scoped — no school_id RLS) ─────────────

CREATE TABLE IF NOT EXISTS "tc_verification_lookups" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"     uuid NOT NULL,
  "tc_number"     text,
  "lookup_method" text NOT NULL DEFAULT 'HASH',
  "result"        text NOT NULL DEFAULT 'NOT_FOUND',
  "client_ip"     text,
  "created_at"    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "tc_verification_lookups_ip_idx"
  ON "tc_verification_lookups"("client_ip", "created_at");

CREATE INDEX IF NOT EXISTS "tc_verification_lookups_school_idx"
  ON "tc_verification_lookups"("school_id");

-- ─── FK: scholar_register_entry_id on student_exit_requests (deferred) ────────

ALTER TABLE "student_exit_requests"
  ADD CONSTRAINT "exit_requests_scholar_register_fk"
  FOREIGN KEY ("scholar_register_entry_id")
  REFERENCES "scholar_register_entries"("id")
  ON DELETE SET NULL;

-- ─── RLS: student_exit_requests ───────────────────────────────────────────────

ALTER TABLE "student_exit_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "student_exit_requests" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "student_exit_requests_tenant_isolation" ON "student_exit_requests";
CREATE POLICY "student_exit_requests_tenant_isolation"
  ON "student_exit_requests" FOR ALL
  USING (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  )
  WITH CHECK (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  );

-- ─── RLS: scholar_register_entries ────────────────────────────────────────────

ALTER TABLE "scholar_register_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scholar_register_entries" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "scholar_register_entries_tenant_isolation" ON "scholar_register_entries";
CREATE POLICY "scholar_register_entries_tenant_isolation"
  ON "scholar_register_entries" FOR ALL
  USING (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  )
  WITH CHECK (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  );

-- ─── RLS: transfer_certificates ───────────────────────────────────────────────

ALTER TABLE "transfer_certificates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "transfer_certificates" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "transfer_certificates_tenant_isolation" ON "transfer_certificates";
CREATE POLICY "transfer_certificates_tenant_isolation"
  ON "transfer_certificates" FOR ALL
  USING (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  )
  WITH CHECK (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  );

-- ─── RLS: tc_verification_lookups ─────────────────────────────────────────────

ALTER TABLE "tc_verification_lookups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tc_verification_lookups" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tc_verification_lookups_tenant_isolation" ON "tc_verification_lookups";
CREATE POLICY "tc_verification_lookups_tenant_isolation"
  ON "tc_verification_lookups" FOR ALL
  USING (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  )
  WITH CHECK (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  );

-- ─── Grant to app roles (safe DO block from WP4 pattern) ─────────────────────

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "student_exit_requests" TO schoolmitra_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "scholar_register_entries" TO schoolmitra_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "transfer_certificates" TO schoolmitra_app;
    GRANT SELECT, INSERT ON "tc_verification_lookups" TO schoolmitra_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "student_exit_requests" TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "scholar_register_entries" TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "transfer_certificates" TO authenticated;
    GRANT SELECT, INSERT ON "tc_verification_lookups" TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "student_exit_requests" TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "scholar_register_entries" TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "transfer_certificates" TO app_user;
    GRANT SELECT, INSERT ON "tc_verification_lookups" TO app_user;
  END IF;
END $$;
