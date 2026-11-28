-- ─── Migration 0080: WP9 Fee Operations Hardening, RTE Exemptions & Exit Caps ──
-- Enums: installment_plan_status, installment_item_status, concession_category,
--        concession_approval_status, rte_claim_status
-- Alters: fee_invoices, fee_concessions
-- Tables: fee_installment_plans, fee_installment_items, rte_reimbursement_claims
-- RLS: ENABLE + FORCE ROW LEVEL SECURITY on all 3 new tables
-- ─────────────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "installment_plan_status" AS ENUM (
    'PENDING_APPROVAL',
    'ACTIVE',
    'COMPLETED',
    'DEFAULTED',
    'CANCELLED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "installment_item_status" AS ENUM (
    'PENDING',
    'PAID',
    'PARTIAL',
    'OVERDUE'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "concession_category" AS ENUM (
    'GENERAL',
    'RTE_STATUTORY',
    'SIBLING',
    'STAFF_WARD',
    'SCHOLARSHIP'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "concession_approval_status" AS ENUM (
    'AUTO_APPLIED',
    'PENDING_APPROVAL',
    'APPROVED',
    'REJECTED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "rte_claim_status" AS ENUM (
    'ACCRUED',
    'SUBMITTED_TO_STATE',
    'PARTIALLY_SETTLED',
    'SETTLED'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ─── Extend fee_invoices ──────────────────────────────────────────────────────

ALTER TABLE "fee_invoices"
  ADD COLUMN IF NOT EXISTS "last_late_fee_applied_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "exit_capped_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "exit_capped_month" text;

-- ─── Extend fee_concessions ───────────────────────────────────────────────────

ALTER TABLE "fee_concessions"
  ADD COLUMN IF NOT EXISTS "concession_category" "concession_category" NOT NULL DEFAULT 'GENERAL',
  ADD COLUMN IF NOT EXISTS "approval_status" "concession_approval_status" NOT NULL DEFAULT 'AUTO_APPLIED',
  ADD COLUMN IF NOT EXISTS "requested_by_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "requested_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "decided_by_id" uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "decided_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "decision_notes" text;

-- ─── fee_installment_plans ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "fee_installment_plans" (
  "id"                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"          uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "academic_year_id"   uuid NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "student_id"         uuid NOT NULL REFERENCES "students"("id") ON DELETE RESTRICT,
  "invoice_id"         uuid NOT NULL REFERENCES "fee_invoices"("id") ON DELETE CASCADE,
  "total_installments" integer NOT NULL,
  "status"             "installment_plan_status" NOT NULL DEFAULT 'ACTIVE',
  "created_by_id"      uuid NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT,
  "approved_by_id"     uuid REFERENCES "users"("id") ON DELETE RESTRICT,
  "created_at"         timestamptz NOT NULL DEFAULT now(),
  "updated_at"         timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "fee_installment_plans_active_uidx"
  ON "fee_installment_plans"("school_id", "invoice_id")
  WHERE "status" IN ('PENDING_APPROVAL', 'ACTIVE');

CREATE INDEX IF NOT EXISTS "fee_installment_plans_school_student_idx"
  ON "fee_installment_plans"("school_id", "student_id");

-- ─── fee_installment_items ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "fee_installment_items" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"   uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "plan_id"     uuid NOT NULL REFERENCES "fee_installment_plans"("id") ON DELETE CASCADE,
  "sequence_no" integer NOT NULL,
  "due_date"    date NOT NULL,
  "amount"      numeric(12,2) NOT NULL,
  "paid_amount" numeric(12,2) NOT NULL DEFAULT 0,
  "status"      "installment_item_status" NOT NULL DEFAULT 'PENDING',
  "created_at"  timestamptz NOT NULL DEFAULT now(),
  "updated_at"  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "fee_installment_items_plan_seq_uidx"
  ON "fee_installment_items"("plan_id", "sequence_no");

CREATE INDEX IF NOT EXISTS "fee_installment_items_school_due_idx"
  ON "fee_installment_items"("school_id", "due_date", "status");

-- ─── rte_reimbursement_claims ─────────────────────────────────────────────────
-- Note: voucher_id is nullable uuid without FK until WP10a accounting vouchers land.

CREATE TABLE IF NOT EXISTS "rte_reimbursement_claims" (
  "id"                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"               uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "academic_year_id"        uuid NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "student_id"              uuid NOT NULL REFERENCES "students"("id") ON DELETE RESTRICT,
  "tuition_exempted_amount" numeric(12,2) NOT NULL DEFAULT 0,
  "state_reimbursement_cap" numeric(12,2) NOT NULL DEFAULT 0,
  "claim_status"            "rte_claim_status" NOT NULL DEFAULT 'ACCRUED',
  "voucher_id"              uuid,
  "created_at"              timestamptz NOT NULL DEFAULT now(),
  "updated_at"              timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "rte_reimbursement_claims_school_year_student_uidx"
  ON "rte_reimbursement_claims"("school_id", "academic_year_id", "student_id");

CREATE INDEX IF NOT EXISTS "rte_reimbursement_claims_school_status_idx"
  ON "rte_reimbursement_claims"("school_id", "claim_status");

-- ─── RLS: fee_installment_plans, fee_installment_items, rte_reimbursement_claims

ALTER TABLE "fee_installment_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fee_installment_plans" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fee_installment_plans_tenant_isolation" ON "fee_installment_plans";
CREATE POLICY "fee_installment_plans_tenant_isolation"
  ON "fee_installment_plans" FOR ALL
  USING (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  )
  WITH CHECK (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  );

ALTER TABLE "fee_installment_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fee_installment_items" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fee_installment_items_tenant_isolation" ON "fee_installment_items";
CREATE POLICY "fee_installment_items_tenant_isolation"
  ON "fee_installment_items" FOR ALL
  USING (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  )
  WITH CHECK (
    school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid
  );

ALTER TABLE "rte_reimbursement_claims" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rte_reimbursement_claims" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "rte_reimbursement_claims_tenant_isolation" ON "rte_reimbursement_claims";
CREATE POLICY "rte_reimbursement_claims_tenant_isolation"
  ON "rte_reimbursement_claims" FOR ALL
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
    GRANT SELECT, INSERT, UPDATE, DELETE ON "fee_installment_plans" TO schoolmitra_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "fee_installment_items" TO schoolmitra_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "rte_reimbursement_claims" TO schoolmitra_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "fee_installment_plans" TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "fee_installment_items" TO authenticated;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "rte_reimbursement_claims" TO authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON "fee_installment_plans" TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "fee_installment_items" TO app_user;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "rte_reimbursement_claims" TO app_user;
  END IF;
END $$;
