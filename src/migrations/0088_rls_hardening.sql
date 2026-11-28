-- Release Gate 0088: 100% Tenant RLS Coverage & FORCE RLS Hardening
-- Closes all remaining pre-existing FORCE ROW LEVEL SECURITY gaps on Question Bank
-- tables and ensures explicit schema-agnostic RLS + FORCE RLS on JIT audit tables
-- while preserving 0060's append-only RESTRICTIVE policies on jit_access_audit_logs.

-- 1. Question Bank & Question Paper tables (FORCE ROW LEVEL SECURITY + explicit NULLIF policies)
ALTER TABLE "question_bank" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "question_bank" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_question_bank" ON "question_bank";
CREATE POLICY "tenant_isolation_question_bank" ON "question_bank"
  USING ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "question_paper_blueprints" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "question_paper_blueprints" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_question_paper_blueprints" ON "question_paper_blueprints";
CREATE POLICY "tenant_isolation_question_paper_blueprints" ON "question_paper_blueprints"
  USING ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "question_papers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "question_papers" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_question_papers" ON "question_papers";
CREATE POLICY "tenant_isolation_question_papers" ON "question_papers"
  USING ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "question_paper_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "question_paper_items" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_question_paper_items" ON "question_paper_items";
CREATE POLICY "tenant_isolation_question_paper_items" ON "question_paper_items"
  USING ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

-- 2. JIT Audit Sessions & Access Audit Logs (preserve 0060's restrictive append-only & secdef rules)
ALTER TABLE "jit_audit_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "jit_audit_sessions" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_or_platform_jit_audit_sessions" ON "jit_audit_sessions";
CREATE POLICY "tenant_or_platform_jit_audit_sessions" ON "jit_audit_sessions"
  USING (
    "school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid
    OR current_setting('app.current_role', true) = 'PLATFORM_ADMIN'
  )
  WITH CHECK (
    "school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid
    OR current_setting('app.current_role', true) = 'PLATFORM_ADMIN'
  );

ALTER TABLE "jit_access_audit_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "jit_access_audit_logs" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_or_platform_jit_access_audit_logs_read" ON "jit_access_audit_logs";
CREATE POLICY "tenant_or_platform_jit_access_audit_logs_read" ON "jit_access_audit_logs"
  FOR SELECT
  USING (
    "school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid
    OR current_setting('app.current_role', true) = 'PLATFORM_ADMIN'
  );

-- 3. Role Grants for question bank tables
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      question_bank, question_paper_blueprints, question_papers, question_paper_items
    TO schoolmitra_app;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      question_bank, question_paper_blueprints, question_papers, question_paper_items
    TO authenticated;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      question_bank, question_paper_blueprints, question_papers, question_paper_items
    TO app_user;
  END IF;
END $$;

-- 4. Ensure schoolmitra_owner (owns jit_audit_sessions & jit_access_audit_logs)
-- holds USAGE on schema public so ON DELETE CASCADE triggers from schools work cleanly.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_owner') THEN
    GRANT USAGE ON SCHEMA public TO schoolmitra_owner;
  END IF;
END $$;
