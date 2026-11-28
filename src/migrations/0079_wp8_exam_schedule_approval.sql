-- ─── Migration 0079: WP8 Exam Timetable Generator & Principal Approval ────────
-- Enums: exam_series_type, exam_approval_status, exam_proposal_status
-- Alters: exams (exam_series_type, approval_status, submitted/approved/scheduled fields, approval_snapshot)
-- Table: exam_schedule_proposals
-- RLS: ENABLE + FORCE ROW LEVEL SECURITY on exam_schedule_proposals
-- ─────────────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "exam_series_type" AS ENUM (
    'REGULAR_MAIN',
    'CLASS_X_SECOND_BOARD',
    'SUPPLEMENTARY_COMPARTMENT',
    'UNIT_TEST'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "exam_approval_status" AS ENUM (
    'DRAFT',
    'SUBMITTED_FOR_APPROVAL',
    'APPROVED',
    'PUBLISHED',
    'REJECTED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "exam_proposal_status" AS ENUM (
    'PROPOSED',
    'ACCEPTED',
    'REJECTED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ─── Extend exams ─────────────────────────────────────────────────────────────

ALTER TABLE "exams"
  ADD COLUMN IF NOT EXISTS "exam_series_type" "exam_series_type" NOT NULL DEFAULT 'REGULAR_MAIN',
  ADD COLUMN IF NOT EXISTS "approval_status" "exam_approval_status" NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN IF NOT EXISTS "submitted_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "submitted_by_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "approved_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "approved_by_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "scheduled_approval_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "rejection_reason" text,
  ADD COLUMN IF NOT EXISTS "approval_snapshot" jsonb;

CREATE INDEX IF NOT EXISTS "exams_school_approval_idx"
  ON "exams"("school_id", "approval_status", "scheduled_approval_at");

-- ─── exam_schedule_proposals ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "exam_schedule_proposals" (
  "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"           uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "exam_id"             uuid NOT NULL REFERENCES "exams"("id") ON DELETE CASCADE,
  "class_id"            uuid NOT NULL REFERENCES "classes"("id") ON DELETE RESTRICT,
  "subject_id"          uuid NOT NULL REFERENCES "subjects"("id") ON DELETE RESTRICT,
  "proposed_date"       date NOT NULL,
  "proposed_start_time" time NOT NULL,
  "duration_minutes"    integer NOT NULL DEFAULT 180,
  "status"              "exam_proposal_status" NOT NULL DEFAULT 'PROPOSED',
  "generated_by_id"     uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at"          timestamptz NOT NULL DEFAULT now(),
  "updated_at"          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "exam_schedule_proposals_unique"
  ON "exam_schedule_proposals"("exam_id", "class_id", "subject_id");

CREATE INDEX IF NOT EXISTS "exam_schedule_proposals_school_exam_idx"
  ON "exam_schedule_proposals"("school_id", "exam_id");

-- ─── RLS: exam_schedule_proposals ─────────────────────────────────────────────

ALTER TABLE "exam_schedule_proposals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "exam_schedule_proposals" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "exam_schedule_proposals_tenant_isolation" ON "exam_schedule_proposals";
CREATE POLICY "exam_schedule_proposals_tenant_isolation"
  ON "exam_schedule_proposals" FOR ALL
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
    GRANT SELECT, INSERT, UPDATE, DELETE ON "exam_schedule_proposals" TO schoolmitra_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "exam_schedule_proposals" TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "exam_schedule_proposals" TO app_user;
  END IF;
END $$;
