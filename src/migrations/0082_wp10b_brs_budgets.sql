-- WP10b: Bank Reconciliation Items & Budgets
-- Migration 0082

-- ─── bank_reconciliation_items ────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "bank_reconciliation_items" (
  "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"             uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "bank_account_id"       uuid NOT NULL REFERENCES "bank_accounts"("id") ON DELETE CASCADE,
  "statement_date"        date NOT NULL,
  "reference"             text,
  "description"           text NOT NULL,
  "amount"                numeric(12,2) NOT NULL,
  "direction"             text NOT NULL CHECK ("direction" IN ('CREDIT', 'DEBIT')),
  "statement_line_hash"   text NOT NULL,
  "ledger_transaction_id" uuid REFERENCES "account_ledger_transactions"("id") ON DELETE SET NULL,
  "matched_at"            timestamptz,
  "matched_by_id"         uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at"            timestamptz NOT NULL DEFAULT now(),
  "updated_at"            timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "bank_reconciliation_items_school_ledger_uidx"
  ON "bank_reconciliation_items"("school_id", "ledger_transaction_id")
  WHERE "ledger_transaction_id" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "bank_reconciliation_items_dedup_uidx"
  ON "bank_reconciliation_items"("school_id", "bank_account_id", "statement_line_hash");

CREATE INDEX IF NOT EXISTS "bank_reconciliation_items_school_bank_date_idx"
  ON "bank_reconciliation_items"("school_id", "bank_account_id", "statement_date");

-- ─── budgets ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "budgets" (
  "id"               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"        uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "academic_year_id" uuid NOT NULL REFERENCES "academic_years"("id") ON DELETE RESTRICT,
  "account_id"       uuid NOT NULL REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT,
  "budget_amount"    numeric(12,2) NOT NULL DEFAULT 0,
  "created_at"       timestamptz NOT NULL DEFAULT now(),
  "updated_at"       timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "budgets_school_year_account_uidx"
  ON "budgets"("school_id", "academic_year_id", "account_id");

-- ─── RLS: bank_reconciliation_items, budgets ──────────────────────────────────

ALTER TABLE "bank_reconciliation_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bank_reconciliation_items" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bank_reconciliation_items_tenant_isolation" ON "bank_reconciliation_items";
CREATE POLICY "bank_reconciliation_items_tenant_isolation"
  ON "bank_reconciliation_items" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "budgets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "budgets" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "budgets_tenant_isolation" ON "budgets";
CREATE POLICY "budgets_tenant_isolation"
  ON "budgets" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "bank_reconciliation_items", "budgets" TO schoolmitra_app;
EXCEPTION WHEN undefined_object THEN null;
END $$;
DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "bank_reconciliation_items", "budgets" TO authenticated;
EXCEPTION WHEN undefined_object THEN null;
END $$;
DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "bank_reconciliation_items", "budgets" TO app_user;
EXCEPTION WHEN undefined_object THEN null;
END $$;
