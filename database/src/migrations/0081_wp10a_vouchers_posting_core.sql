-- WP10a: Voucher & Posting Core, Fiscal Periods, Idempotent System Vouchers, and Legacy Backfill
-- Migration 0081

-- ─── Enums ────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  CREATE TYPE "voucher_type" AS ENUM (
    'RECEIPT',
    'PAYMENT',
    'CONTRA',
    'JOURNAL',
    'CREDIT_NOTE',
    'DEBIT_NOTE',
    'SALES',
    'PURCHASE'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "voucher_party_type" AS ENUM (
    'STUDENT',
    'VENDOR',
    'STAFF',
    'GOVERNMENT_RTE',
    'OTHER'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "voucher_status" AS ENUM (
    'DRAFT',
    'PENDING_APPROVAL',
    'APPROVED',
    'REJECTED',
    'POSTED',
    'CANCELLED'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "voucher_source_type" AS ENUM (
    'MANUAL',
    'FEE_PAYMENT',
    'PAYROLL',
    'REFUND',
    'TC_SETTLEMENT',
    'BOARD_EXAM_FEE',
    'RTE_REIMBURSEMENT',
    'LIBRARY_FINE',
    'INVENTORY',
    'LATE_FEE_ACCRUAL',
    'ADJUSTMENT'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

DO $$ BEGIN
  CREATE TYPE "fiscal_period_status" AS ENUM (
    'OPEN',
    'LOCKED'
  );
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- ─── fiscal_periods ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "fiscal_periods" (
  "id"                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"            uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "financial_year_start" date NOT NULL,
  "financial_year_end"   date NOT NULL,
  "status"               "fiscal_period_status" NOT NULL DEFAULT 'OPEN',
  "locked_at"            timestamptz,
  "locked_by_id"         uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "lock_reason"          text,
  "created_at"           timestamptz NOT NULL DEFAULT now(),
  "updated_at"           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "fiscal_periods_date_order_chk" CHECK ("financial_year_end" >= "financial_year_start")
);

CREATE UNIQUE INDEX IF NOT EXISTS "fiscal_periods_school_range_uidx"
  ON "fiscal_periods"("school_id", "financial_year_start", "financial_year_end");

CREATE INDEX IF NOT EXISTS "fiscal_periods_school_status_idx"
  ON "fiscal_periods"("school_id", "status");

-- ─── vouchers ─────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "vouchers" (
  "id"                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"             uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "academic_year_id"      uuid REFERENCES "academic_years"("id") ON DELETE SET NULL,
  "voucher_type"          "voucher_type" NOT NULL,
  "voucher_number"        text NOT NULL,
  "voucher_date"          date NOT NULL,
  "narration"             text NOT NULL,
  "party_type"            "voucher_party_type",
  "party_id"              uuid,
  "amount"                numeric(12,2) NOT NULL,
  "tds_rate"              numeric(5,2) NOT NULL DEFAULT 0,
  "status"                "voucher_status" NOT NULL DEFAULT 'DRAFT',
  "source_type"           "voucher_source_type" NOT NULL DEFAULT 'MANUAL',
  "source_id"             uuid,
  "reversed_voucher_id"   uuid REFERENCES "vouchers"("id") ON DELETE RESTRICT,
  "attachments"           jsonb NOT NULL DEFAULT '[]'::jsonb,
  "prepared_by_id"        uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_by_id"        uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_at"           timestamptz,
  "rejection_reason"      text,
  "ledger_transaction_id" uuid,
  "created_at"            timestamptz NOT NULL DEFAULT now(),
  "updated_at"            timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "vouchers_positive_amount_chk" CHECK ("amount" > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "vouchers_school_type_number_uidx"
  ON "vouchers"("school_id", "voucher_type", "voucher_number");

CREATE UNIQUE INDEX IF NOT EXISTS "vouchers_source_idempotency_uidx"
  ON "vouchers"("school_id", "source_type", "source_id", "voucher_type")
  WHERE "source_id" IS NOT NULL AND "source_type" <> 'MANUAL';

CREATE UNIQUE INDEX IF NOT EXISTS "vouchers_reversed_voucher_uidx"
  ON "vouchers"("school_id", "reversed_voucher_id")
  WHERE "reversed_voucher_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "vouchers_school_date_status_idx"
  ON "vouchers"("school_id", "voucher_date", "status");

-- ─── voucher_lines ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "voucher_lines" (
  "id"            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"     uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "voucher_id"    uuid NOT NULL REFERENCES "vouchers"("id") ON DELETE CASCADE,
  "account_id"    uuid NOT NULL REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT,
  "debit_amount"  numeric(12,2) NOT NULL DEFAULT 0,
  "credit_amount" numeric(12,2) NOT NULL DEFAULT 0,
  "tax_rate"      numeric(5,2) NOT NULL DEFAULT 0,
  "tax_amount"    numeric(12,2) NOT NULL DEFAULT 0,
  "particulars"   text,
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  "updated_at"    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "voucher_lines_one_positive_side_chk" CHECK (
    ("debit_amount" > 0 AND "credit_amount" = 0) OR
    ("credit_amount" > 0 AND "debit_amount" = 0)
  )
);

CREATE INDEX IF NOT EXISTS "voucher_lines_voucher_idx"
  ON "voucher_lines"("voucher_id");

CREATE INDEX IF NOT EXISTS "voucher_lines_school_account_idx"
  ON "voucher_lines"("school_id", "account_id");

-- ─── account_ledger_transactions & rte_reimbursement_claims linkage ───────────

ALTER TABLE "account_ledger_transactions"
  ADD COLUMN IF NOT EXISTS "voucher_id" uuid REFERENCES "vouchers"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "voucher_line_id" uuid REFERENCES "voucher_lines"("id") ON DELETE RESTRICT;

CREATE UNIQUE INDEX IF NOT EXISTS "ledger_tx_voucher_line_uidx"
  ON "account_ledger_transactions"("voucher_line_id")
  WHERE "voucher_line_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "ledger_tx_voucher_idx"
  ON "account_ledger_transactions"("voucher_id")
  WHERE "voucher_id" IS NOT NULL;

DO $$ BEGIN
  ALTER TABLE "rte_reimbursement_claims"
    ADD CONSTRAINT "rte_reimbursement_claims_voucher_id_fk"
    FOREIGN KEY ("voucher_id") REFERENCES "vouchers"("id") ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN null;
END $$;

-- ─── RLS: fiscal_periods, vouchers, voucher_lines ─────────────────────────────

ALTER TABLE "fiscal_periods" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fiscal_periods" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fiscal_periods_tenant_isolation" ON "fiscal_periods";
CREATE POLICY "fiscal_periods_tenant_isolation"
  ON "fiscal_periods" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "vouchers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vouchers" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vouchers_tenant_isolation" ON "vouchers";
CREATE POLICY "vouchers_tenant_isolation"
  ON "vouchers" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "voucher_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "voucher_lines" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "voucher_lines_tenant_isolation" ON "voucher_lines";
CREATE POLICY "voucher_lines_tenant_isolation"
  ON "voucher_lines" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "fiscal_periods", "vouchers", "voucher_lines" TO schoolmitra_app;
EXCEPTION WHEN undefined_object THEN null;
END $$;
DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "fiscal_periods", "vouchers", "voucher_lines" TO authenticated;
EXCEPTION WHEN undefined_object THEN null;
END $$;
DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "fiscal_periods", "vouchers", "voucher_lines" TO app_user;
EXCEPTION WHEN undefined_object THEN null;
END $$;

-- ─── Seed OPEN Fiscal Periods (2026-04-01..2027-03-31 + legacy voucher FYs) ───

INSERT INTO "fiscal_periods" ("school_id", "financial_year_start", "financial_year_end", "status")
SELECT s."id", DATE '2026-04-01', DATE '2027-03-31', 'OPEN'::"fiscal_period_status"
FROM "schools" s
WHERE NOT EXISTS (
  SELECT 1 FROM "fiscal_periods" fp
  WHERE fp."school_id" = s."id"
    AND DATE '2026-04-01' <= fp."financial_year_end"
    AND DATE '2027-03-31' >= fp."financial_year_start"
);

INSERT INTO "fiscal_periods" ("school_id", "financial_year_start", "financial_year_end", "status")
SELECT DISTINCT
  src."school_id",
  make_date(src."fy_start_year", 4, 1),
  make_date(src."fy_start_year" + 1, 3, 31),
  'OPEN'::"fiscal_period_status"
FROM (
  SELECT
    "school_id",
    CASE
      WHEN EXTRACT(MONTH FROM ("entry_date" AT TIME ZONE 'UTC')) >= 4
        THEN EXTRACT(YEAR FROM ("entry_date" AT TIME ZONE 'UTC'))::int
      ELSE (EXTRACT(YEAR FROM ("entry_date" AT TIME ZONE 'UTC'))::int - 1)
    END AS "fy_start_year"
  FROM "income_vouchers"
  UNION
  SELECT
    "school_id",
    CASE
      WHEN EXTRACT(MONTH FROM ("entry_date" AT TIME ZONE 'UTC')) >= 4
        THEN EXTRACT(YEAR FROM ("entry_date" AT TIME ZONE 'UTC'))::int
      ELSE (EXTRACT(YEAR FROM ("entry_date" AT TIME ZONE 'UTC'))::int - 1)
    END AS "fy_start_year"
  FROM "expense_vouchers"
) src
WHERE NOT EXISTS (
  SELECT 1 FROM "fiscal_periods" fp
  WHERE fp."school_id" = src."school_id"
    AND make_date(src."fy_start_year", 4, 1) <= fp."financial_year_end"
    AND make_date(src."fy_start_year" + 1, 3, 31) >= fp."financial_year_start"
);

-- ─── Backfill Legacy income_vouchers (RECEIPT) & expense_vouchers (PAYMENT) ───

DO $$
DECLARE
  rec record;
  v_id uuid;
  v_dr_acc uuid;
  v_cr_acc uuid;
  v_dr_line_id uuid;
  v_cr_line_id uuid;
  v_income_count int := 0;
  v_income_sum numeric(14,2) := 0;
  v_expense_count int := 0;
  v_expense_sum numeric(14,2) := 0;
  v_backfill_receipt_count int := 0;
  v_backfill_receipt_sum numeric(14,2) := 0;
  v_backfill_payment_count int := 0;
  v_backfill_payment_sum numeric(14,2) := 0;
BEGIN
  -- Bypass RLS inside migration backfill block
  PERFORM set_config('row_security', 'off', true);

  -- 1. Backfill income_vouchers -> RECEIPT
  FOR rec IN
    SELECT iv.*
    FROM "income_vouchers" iv
    WHERE iv."amount" > 0
      AND NOT EXISTS (
        SELECT 1 FROM "vouchers" v
        WHERE v."school_id" = iv."school_id"
          AND v."source_type" = 'ADJUSTMENT'
          AND v."source_id" = iv."id"
          AND v."voucher_type" = 'RECEIPT'
      )
  LOOP
    -- Ensure fallback CoA rows exist for school if needed
    SELECT id INTO v_dr_acc FROM "chart_of_accounts"
      WHERE "school_id" = rec."school_id" AND "type" = 'ASSET' AND "is_active" = true
      ORDER BY CASE WHEN "code" IN ('1001', '1002', 'CASH', 'BANK') THEN 0 ELSE 1 END, "created_at" ASC
      LIMIT 1;
    SELECT id INTO v_cr_acc FROM "chart_of_accounts"
      WHERE "school_id" = rec."school_id" AND "type" = 'REVENUE' AND "is_active" = true
      ORDER BY "created_at" ASC
      LIMIT 1;

    -- Prefer accounts from existing account_ledger_transactions if present
    SELECT
      COALESCE(MAX("debit_account_id"::text)::uuid, v_dr_acc),
      COALESCE(MAX("credit_account_id"::text)::uuid, v_cr_acc)
    INTO v_dr_acc, v_cr_acc
    FROM "account_ledger_transactions"
    WHERE "school_id" = rec."school_id"
      AND "source_type" = 'INCOME_VOUCHER'
      AND "source_id" = rec."id";

    IF v_dr_acc IS NOT NULL AND v_cr_acc IS NOT NULL THEN
      INSERT INTO "vouchers" (
        "school_id", "voucher_type", "voucher_number", "voucher_date", "narration",
        "party_type", "amount", "status", "source_type", "source_id",
        "prepared_by_id", "approved_by_id", "approved_at", "created_at", "updated_at"
      ) VALUES (
        rec."school_id",
        'RECEIPT',
        'BF-RCP-' || rec."voucher_number",
        (rec."entry_date" AT TIME ZONE 'UTC')::date,
        COALESCE(NULLIF(trim(rec."remarks"), ''), 'Backfilled Income Voucher ' || rec."voucher_number"),
        'OTHER',
        rec."amount",
        'POSTED',
        'ADJUSTMENT',
        rec."id",
        rec."created_by_id",
        rec."created_by_id",
        rec."created_at",
        rec."created_at",
        rec."updated_at"
      )
      ON CONFLICT DO NOTHING
      RETURNING "id" INTO v_id;

      IF v_id IS NOT NULL THEN
        INSERT INTO "voucher_lines" ("school_id", "voucher_id", "account_id", "debit_amount", "credit_amount", "particulars")
        VALUES (rec."school_id", v_id, v_dr_acc, rec."amount", 0, 'Cash/Bank Receipt')
        RETURNING "id" INTO v_dr_line_id;

        INSERT INTO "voucher_lines" ("school_id", "voucher_id", "account_id", "debit_amount", "credit_amount", "particulars")
        VALUES (rec."school_id", v_id, v_cr_acc, 0, rec."amount", 'Income Credit')
        RETURNING "id" INTO v_cr_line_id;

        UPDATE "account_ledger_transactions"
        SET "voucher_id" = v_id,
            "voucher_line_id" = CASE
              WHEN "transaction_type" = 'DEBIT' AND "voucher_line_id" IS NULL THEN v_dr_line_id
              WHEN "transaction_type" = 'CREDIT' AND "voucher_line_id" IS NULL THEN v_cr_line_id
              ELSE "voucher_line_id"
            END
        WHERE "school_id" = rec."school_id"
          AND "source_type" = 'INCOME_VOUCHER'
          AND "source_id" = rec."id"
          AND "voucher_id" IS NULL;
      END IF;
    END IF;
  END LOOP;

  -- 2. Backfill expense_vouchers -> PAYMENT
  FOR rec IN
    SELECT ev.*
    FROM "expense_vouchers" ev
    WHERE ev."amount" > 0
      AND NOT EXISTS (
        SELECT 1 FROM "vouchers" v
        WHERE v."school_id" = ev."school_id"
          AND v."source_type" = 'ADJUSTMENT'
          AND v."source_id" = ev."id"
          AND v."voucher_type" = 'PAYMENT'
      )
  LOOP
    SELECT id INTO v_dr_acc FROM "chart_of_accounts"
      WHERE "school_id" = rec."school_id" AND "type" = 'EXPENSE' AND "is_active" = true
      ORDER BY "created_at" ASC
      LIMIT 1;
    SELECT id INTO v_cr_acc FROM "chart_of_accounts"
      WHERE "school_id" = rec."school_id" AND "type" = 'ASSET' AND "is_active" = true
      ORDER BY CASE WHEN "code" IN ('1001', '1002', 'CASH', 'BANK') THEN 0 ELSE 1 END, "created_at" ASC
      LIMIT 1;

    SELECT
      COALESCE(MAX("debit_account_id"::text)::uuid, v_dr_acc),
      COALESCE(MAX("credit_account_id"::text)::uuid, v_cr_acc)
    INTO v_dr_acc, v_cr_acc
    FROM "account_ledger_transactions"
    WHERE "school_id" = rec."school_id"
      AND "source_type" = 'EXPENSE_VOUCHER'
      AND "source_id" = rec."id";

    IF v_dr_acc IS NOT NULL AND v_cr_acc IS NOT NULL THEN
      INSERT INTO "vouchers" (
        "school_id", "voucher_type", "voucher_number", "voucher_date", "narration",
        "party_type", "amount", "status", "source_type", "source_id",
        "prepared_by_id", "approved_by_id", "approved_at", "created_at", "updated_at"
      ) VALUES (
        rec."school_id",
        'PAYMENT',
        'BF-PMT-' || rec."voucher_number",
        (rec."entry_date" AT TIME ZONE 'UTC')::date,
        COALESCE(NULLIF(trim(rec."remarks"), ''), 'Backfilled Expense Voucher ' || rec."voucher_number"),
        CASE WHEN rec."vendor_name" IS NOT NULL THEN 'VENDOR'::"voucher_party_type" ELSE 'OTHER'::"voucher_party_type" END,
        rec."amount",
        CASE
          WHEN rec."status" IN ('APPROVED', 'PAID') THEN 'POSTED'::"voucher_status"
          WHEN rec."status" = 'REJECTED' THEN 'REJECTED'::"voucher_status"
          ELSE 'PENDING_APPROVAL'::"voucher_status"
        END,
        'ADJUSTMENT',
        rec."id",
        rec."created_by_id",
        rec."approved_by_id",
        rec."approved_at",
        rec."created_at",
        rec."updated_at"
      )
      ON CONFLICT DO NOTHING
      RETURNING "id" INTO v_id;

      IF v_id IS NOT NULL THEN
        INSERT INTO "voucher_lines" ("school_id", "voucher_id", "account_id", "debit_amount", "credit_amount", "particulars")
        VALUES (rec."school_id", v_id, v_dr_acc, rec."amount", 0, 'Expense Debit')
        RETURNING "id" INTO v_dr_line_id;

        INSERT INTO "voucher_lines" ("school_id", "voucher_id", "account_id", "debit_amount", "credit_amount", "particulars")
        VALUES (rec."school_id", v_id, v_cr_acc, 0, rec."amount", 'Cash/Bank Payment')
        RETURNING "id" INTO v_cr_line_id;

        UPDATE "account_ledger_transactions"
        SET "voucher_id" = v_id,
            "voucher_line_id" = CASE
              WHEN "transaction_type" = 'DEBIT' AND "voucher_line_id" IS NULL THEN v_dr_line_id
              WHEN "transaction_type" = 'CREDIT' AND "voucher_line_id" IS NULL THEN v_cr_line_id
              ELSE "voucher_line_id"
            END
        WHERE "school_id" = rec."school_id"
          AND "source_type" = 'EXPENSE_VOUCHER'
          AND "source_id" = rec."id"
          AND "voucher_id" IS NULL;
      END IF;
    END IF;
  END LOOP;

  -- Print 1:1 Reconciliation Report
  SELECT COUNT(*), COALESCE(SUM("amount"), 0) INTO v_income_count, v_income_sum FROM "income_vouchers" WHERE "amount" > 0;
  SELECT COUNT(*), COALESCE(SUM("amount"), 0) INTO v_expense_count, v_expense_sum FROM "expense_vouchers" WHERE "amount" > 0;
  SELECT COUNT(*), COALESCE(SUM("amount"), 0) INTO v_backfill_receipt_count, v_backfill_receipt_sum
    FROM "vouchers" WHERE "voucher_type" = 'RECEIPT' AND "source_type" = 'ADJUSTMENT' AND "voucher_number" LIKE 'BF-RCP-%';
  SELECT COUNT(*), COALESCE(SUM("amount"), 0) INTO v_backfill_payment_count, v_backfill_payment_sum
    FROM "vouchers" WHERE "voucher_type" = 'PAYMENT' AND "source_type" = 'ADJUSTMENT' AND "voucher_number" LIKE 'BF-PMT-%';

  RAISE NOTICE '[0081 Backfill Reconciliation] income_vouchers: % rows (₹%) -> RECEIPT vouchers: % rows (₹%)',
    v_income_count, v_income_sum, v_backfill_receipt_count, v_backfill_receipt_sum;
  RAISE NOTICE '[0081 Backfill Reconciliation] expense_vouchers: % rows (₹%) -> PAYMENT vouchers: % rows (₹%)',
    v_expense_count, v_expense_sum, v_backfill_payment_count, v_backfill_payment_sum;
END $$;
