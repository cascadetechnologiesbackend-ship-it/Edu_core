-- WP14: Full-School Data Export & Migration Archive (migration 0091)
-- Implements persistent async export jobs with BR8 single-active-job-per-school
-- concurrency fence, DPDP Act 2023 SAFE/FULL approval metadata, 7-day expiry,
-- and strict ENABLE + FORCE ROW LEVEL SECURITY.

CREATE TABLE IF NOT EXISTS "data_export_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "requested_by_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "approved_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_at" timestamptz,
  "mode" text NOT NULL DEFAULT 'SAFE',
  "purpose" text NOT NULL DEFAULT 'school archive and portability',
  "scope_years" jsonb NOT NULL DEFAULT '"ALL"'::jsonb,
  "status" text NOT NULL DEFAULT 'PENDING_APPROVAL',
  "attempt_count" integer NOT NULL DEFAULT 0,
  "current_module" text,
  "module_progress" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "estimate_json" jsonb,
  "manifest_json" jsonb,
  "verification_report" jsonb,
  "checksum_sha256" text,
  "s3_key" text,
  "file_size_bytes" bigint,
  "worker_lock_token" text,
  "worker_heartbeat_at" timestamptz,
  "error_message" text,
  "expires_at" timestamptz NOT NULL DEFAULT (now() + interval '7 days'),
  "expired_at" timestamptz,
  "rollover_run_id" uuid REFERENCES "rollover_runs"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "data_export_jobs_mode_chk" CHECK ("mode" IN ('SAFE', 'FULL')),
  CONSTRAINT "data_export_jobs_status_chk" CHECK (
    "status" IN (
      'PENDING_APPROVAL',
      'QUEUED',
      'RUNNING',
      'VERIFYING',
      'COMPLETED',
      'PARTIAL',
      'FAILED',
      'EXPIRED'
    )
  )
);

-- BR8 Concurrency Guard: At most one active export job per school at any time.
CREATE UNIQUE INDEX IF NOT EXISTS "data_export_jobs_active_school_uidx"
  ON "data_export_jobs" ("school_id")
  WHERE "status" IN ('QUEUED', 'RUNNING', 'VERIFYING');

CREATE INDEX IF NOT EXISTS "data_export_jobs_school_created_idx"
  ON "data_export_jobs" ("school_id", "created_at" DESC);

-- Strict Tenant RLS & FORCE RLS (0070/0088 pattern)
ALTER TABLE "data_export_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "data_export_jobs" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_isolation_data_export_jobs" ON "data_export_jobs";
CREATE POLICY "tenant_isolation_data_export_jobs" ON "data_export_jobs"
  USING ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "data_export_jobs" TO schoolmitra_app;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "data_export_jobs" TO authenticated;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "data_export_jobs" TO app_user;
  END IF;
END $$;
