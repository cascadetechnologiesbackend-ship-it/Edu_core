-- Migration 0089: O(1) HMAC Verification Function + PLATFORM_ADMIN Read Restore + Write Fences
-- Fixes:
--   1. security.is_tenant_verified(uuid) was PLPGSQL SECURITY DEFINER called once per row
--      (40,500 calls on student_attendance COUNT(*)) converted to SQL STABLE calling
--      a zero-arg SECURITY DEFINER O(1) function.
--   2. 0060 dropped the PLATFORM_ADMIN FOR SELECT arm, breaking domainEventWorker,
--      dpdpConsentTruth.test.ts Task 2E, examIsolation cross-tenant probes, s4_rls_proofs
--      Tests 7/10/11, runtimeRlsCatalogIsolation Test 9.
--   3. 0060 tenant_isolation_fence FOR ALL RESTRICTIVE also blocked SELECT under
--      PLATFORM_ADMIN when security.verified_session_id IS NULL.
--      Replaced with per-command write fences (FOR INSERT, FOR UPDATE, FOR DELETE).

-- ===== 1. O(1) SECURITY DEFINER function (called once per statement via InitPlan) =====

-- Ensure the secdef owner role exists (created in 0030)
DO $outer$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_secdef_owner') THEN
    CREATE ROLE schoolmitra_secdef_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $outer$;

CREATE OR REPLACE FUNCTION security.current_verified_school_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, security, extensions
AS $funcbody$
DECLARE
  v_verified_school_id text;
  v_secret             text;
  v_message            text;
  v_actor_id           text;
  v_session_id         text;
  v_expires_at         text;
  v_expected_hmac      text;
  v_signature          text;
BEGIN
  -- 1. Cryptographic HMAC verification path (Phase 02.1)
  v_verified_school_id := nullif(current_setting('security.verified_school_id', true), '');
  IF v_verified_school_id IS NOT NULL THEN
    v_actor_id   := current_setting('security.verified_actor_id', true);
    v_session_id := current_setting('security.verified_session_id', true);
    v_expires_at := current_setting('security.verified_expires_at', true);
    v_signature  := current_setting('security.verified_hmac', true);

    IF v_signature IS NOT NULL AND v_actor_id IS NOT NULL AND v_expires_at IS NOT NULL THEN
      IF v_expires_at::bigint >= extract(epoch FROM clock_timestamp())::bigint THEN
        SELECT secret_value INTO v_secret
        FROM security.tenant_secrets
        WHERE key_id = 'tenant_hmac_primary';

        IF v_secret IS NOT NULL THEN
          v_message := v_verified_school_id || ':' || v_actor_id || ':' || COALESCE(v_session_id, '') || ':' || v_expires_at;
          v_expected_hmac := encode(extensions.hmac(v_message::bytea, v_secret::bytea, 'sha256'), 'hex');
          IF v_expected_hmac = v_signature THEN
            BEGIN
              RETURN v_verified_school_id::uuid;
            EXCEPTION WHEN invalid_text_representation THEN
              RETURN NULL;
            END;
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  -- 2. Fallback: GUC-based tenant scope (used by withTenant / local dev)
  BEGIN
    RETURN nullif(current_setting('app.current_school_id', true), '')::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN NULL;
  END;
END;
$funcbody$;

-- Transfer ownership to secdef owner so non-superuser callers cannot redefine it
DO $outer$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_secdef_owner') THEN
    ALTER FUNCTION security.current_verified_school_id() OWNER TO schoolmitra_secdef_owner;
  END IF;
END $outer$;

-- Grant execute to app and platform_admin roles
DO $outer$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    GRANT EXECUTE ON FUNCTION security.current_verified_school_id() TO schoolmitra_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_platform_admin') THEN
    GRANT EXECUTE ON FUNCTION security.current_verified_school_id() TO schoolmitra_platform_admin;
  END IF;
END $outer$;

-- ===== 2. Redefine is_tenant_verified as O(1) SQL STABLE (uses InitPlan) =====

CREATE OR REPLACE FUNCTION security.is_tenant_verified(p_row_school_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public, security, extensions
AS $funcbody$
  SELECT p_row_school_id IS NOT NULL
     AND p_row_school_id = (SELECT security.current_verified_school_id());
$funcbody$;

-- ===== 3. Fix tenant_select_policy: restore PLATFORM_ADMIN FOR SELECT =====
-- Applies to all tables that had their PLATFORM_ADMIN SELECT arm dropped in 0060.

DO $outer$
DECLARE
  tbl text;
  tbls text[] := ARRAY[
    'students','domain_events','consent_records','exams','report_card_setups',
    'classes','exam_schedules','exam_types','academic_years','sections','subjects',
    'fee_invoices','fee_payments','student_attendance','payment_gateway_logs',
    'account_ledger_transactions','rights_requests','dpdp_grievances','data_breach_log',
    'vendor_register','notices','sms_logs','usage_events','result_snapshots',
    'report_card_jobs','report_cards'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbls LOOP
    -- Drop old combined policy (0060 version, possibly missing PLATFORM_ADMIN arm)
    EXECUTE format('DROP POLICY IF EXISTS tenant_select_policy ON %I', tbl);
    -- Recreate with both tenant-verified AND PLATFORM_ADMIN read-only arm
    EXECUTE format(
      $fmt$
        CREATE POLICY tenant_select_policy ON %I
          FOR SELECT
          USING (
            security.is_tenant_verified(school_id)
            OR nullif(current_setting('app.current_role', true), '') = 'PLATFORM_ADMIN'
          )
      $fmt$,
      tbl
    );
  END LOOP;
END $outer$;

-- ===== 4. Replace FOR ALL RESTRICTIVE fence with per-command write fences =====
-- FOR ALL RESTRICTIVE was blocking PLATFORM_ADMIN SELECTs when verified_session_id IS NULL.
-- Replace with write-only fences (INSERT/UPDATE/DELETE) that remain fail-closed for PLATFORM_ADMIN.

DO $outer$
DECLARE
  tbl text;
  tbls text[] := ARRAY[
    'students','domain_events','consent_records','exams','report_card_setups',
    'classes','exam_schedules','exam_types','academic_years','sections','subjects',
    'fee_invoices','fee_payments','student_attendance','payment_gateway_logs',
    'account_ledger_transactions','rights_requests','dpdp_grievances','data_breach_log',
    'vendor_register','notices','sms_logs','usage_events','result_snapshots',
    'report_card_jobs','report_cards'
  ];
BEGIN
  FOREACH tbl IN ARRAY tbls LOOP
    -- Drop the old FOR ALL RESTRICTIVE fence from 0060
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_fence ON %I', tbl);

    -- Insert fence: requires verified tenant scope (PLATFORM_ADMIN writes blocked without it)
    EXECUTE format(
      $fmt$
        CREATE POLICY tenant_write_insert_fence ON %I
          AS RESTRICTIVE
          FOR INSERT
          WITH CHECK (security.is_tenant_verified(school_id))
      $fmt$,
      tbl
    );

    -- Update fence
    EXECUTE format(
      $fmt$
        CREATE POLICY tenant_write_update_fence ON %I
          AS RESTRICTIVE
          FOR UPDATE
          USING (security.is_tenant_verified(school_id))
          WITH CHECK (security.is_tenant_verified(school_id))
      $fmt$,
      tbl
    );

    -- Delete fence
    EXECUTE format(
      $fmt$
        CREATE POLICY tenant_write_delete_fence ON %I
          AS RESTRICTIVE
          FOR DELETE
          USING (security.is_tenant_verified(school_id))
      $fmt$,
      tbl
    );
  END LOOP;
END $outer$;

-- ===== 5. Grants for schoolmitra_app on security schema functions =====
DO $outer$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    GRANT EXECUTE ON FUNCTION security.is_tenant_verified(uuid) TO schoolmitra_app;
  END IF;
END $outer$;
