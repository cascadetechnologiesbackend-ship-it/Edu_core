-- Phase T1–T5: Tally.ERP 9 Accounts Core Migration (0092)
-- Adds Tally group hierarchy + opening/GST/TDS metadata on chart_of_accounts,
-- accounting_vendors (Sundry Creditors), cost_centres, voucher metadata (bank, cost centre, PDC, bill ref),
-- cheque_instruments (PDC & Cheque Bounce), petty_cash_imprests, and relational RLS for fee_group_heads.

-- ─── 1. chart_of_accounts Tally Metadata ──────────────────────────────────────

ALTER TABLE "chart_of_accounts"
  ADD COLUMN IF NOT EXISTS "sub_group" varchar(80),
  ADD COLUMN IF NOT EXISTS "opening_balance" numeric(14,2) NOT NULL DEFAULT '0',
  ADD COLUMN IF NOT EXISTS "opening_balance_type" varchar(10) NOT NULL DEFAULT 'DEBIT',
  ADD COLUMN IF NOT EXISTS "gst_applicability" varchar(24) NOT NULL DEFAULT 'EXEMPT',
  ADD COLUMN IF NOT EXISTS "hsn_sac_code" varchar(24),
  ADD COLUMN IF NOT EXISTS "gst_rate" numeric(5,2) NOT NULL DEFAULT '0',
  ADD COLUMN IF NOT EXISTS "tds_section" varchar(24),
  ADD COLUMN IF NOT EXISTS "is_petty_cash" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "description" text;

-- ─── 2. accounting_vendors (Sundry Creditors Master) ──────────────────────────

CREATE TABLE IF NOT EXISTS "accounting_vendors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "vendor_code" varchar(40) NOT NULL,
  "name" text NOT NULL,
  "legal_name" text,
  "category" varchar(40) NOT NULL DEFAULT 'SUPPLIER',
  "gstin" varchar(20),
  "pan" varchar(16),
  "tds_applicable" boolean NOT NULL DEFAULT false,
  "default_tds_section" varchar(24),
  "default_tds_rate" numeric(5,2) NOT NULL DEFAULT '0',
  "credit_days" integer NOT NULL DEFAULT 30,
  "contact_phone" text,
  "contact_email" text,
  "bank_account_number" text,
  "bank_ifsc" varchar(20),
  "opening_balance" numeric(14,2) NOT NULL DEFAULT '0',
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS "accounting_vendors_school_code_uidx"
  ON "accounting_vendors"("school_id", "vendor_code");
CREATE INDEX IF NOT EXISTS "accounting_vendors_school_idx"
  ON "accounting_vendors"("school_id");

-- ─── 3. cost_centres (Classes, Departments, Transport, Hostel, Events) ───────

CREATE TABLE IF NOT EXISTS "cost_centres" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "code" varchar(40) NOT NULL,
  "name" text NOT NULL,
  "category" varchar(32) NOT NULL DEFAULT 'DEPARTMENT',
  "parent_id" uuid REFERENCES "cost_centres"("id") ON DELETE SET NULL,
  "linked_class_id" uuid,
  "linked_route_id" uuid,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "cost_centres_school_code_uidx"
  ON "cost_centres"("school_id", "code");
CREATE INDEX IF NOT EXISTS "cost_centres_school_category_idx"
  ON "cost_centres"("school_id", "category");

-- ─── 4. vouchers & voucher_lines extensions ───────────────────────────────────

ALTER TABLE "vouchers"
  ADD COLUMN IF NOT EXISTS "bank_account_id" uuid REFERENCES "bank_accounts"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "cost_centre_id" uuid REFERENCES "cost_centres"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "bill_reference" varchar(100),
  ADD COLUMN IF NOT EXISTS "is_post_dated" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "pdc_date" date,
  ADD COLUMN IF NOT EXISTS "instrument_number" varchar(64),
  ADD COLUMN IF NOT EXISTS "instrument_date" date,
  ADD COLUMN IF NOT EXISTS "instrument_status" varchar(24) NOT NULL DEFAULT 'NONE';

ALTER TABLE "voucher_lines"
  ADD COLUMN IF NOT EXISTS "cost_centre_id" uuid REFERENCES "cost_centres"("id") ON DELETE SET NULL;

-- ─── 5. cheque_instruments (PDC Register & Cheque Bounce Tracking) ─────────────

CREATE TABLE IF NOT EXISTS "cheque_instruments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "direction" varchar(24) NOT NULL,
  "cheque_number" varchar(64) NOT NULL,
  "cheque_date" date NOT NULL,
  "is_post_dated" boolean NOT NULL DEFAULT false,
  "bank_name" text,
  "drawn_on_bank" text,
  "amount" numeric(12,2) NOT NULL,
  "party_type" varchar(32),
  "party_id" uuid,
  "party_name" text,
  "student_fee_invoice_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "bank_account_id" uuid REFERENCES "bank_accounts"("id") ON DELETE SET NULL,
  "voucher_id" uuid REFERENCES "vouchers"("id") ON DELETE SET NULL,
  "payment_id" uuid,
  "status" varchar(24) NOT NULL DEFAULT 'DEPOSITED',
  "deposited_at" timestamptz,
  "cleared_at" timestamptz,
  "bounced_at" timestamptz,
  "bounce_reason" text,
  "bank_charges_paise" integer NOT NULL DEFAULT 0,
  "bounce_penalty_invoice_id" uuid,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "cheque_instruments_school_status_date_idx"
  ON "cheque_instruments"("school_id", "status", "cheque_date");
CREATE INDEX IF NOT EXISTS "cheque_instruments_school_num_idx"
  ON "cheque_instruments"("school_id", "cheque_number");

-- ─── 6. petty_cash_imprests ───────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "petty_cash_imprests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "custodian_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "custodian_name" text NOT NULL,
  "coa_account_id" uuid NOT NULL REFERENCES "chart_of_accounts"("id") ON DELETE RESTRICT,
  "float_limit" numeric(12,2) NOT NULL DEFAULT '5000.00',
  "current_balance" numeric(12,2) NOT NULL DEFAULT '0.00',
  "last_replenished_at" timestamptz,
  "is_active" boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "petty_cash_imprests_school_idx"
  ON "petty_cash_imprests"("school_id");

-- ─── 7. Strict Tenant RLS + FORCE RLS & Grants ───────────────────────────────

ALTER TABLE "accounting_vendors" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_vendors" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_accounting_vendors" ON "accounting_vendors";
CREATE POLICY "tenant_isolation_accounting_vendors" ON "accounting_vendors"
  USING ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "cost_centres" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cost_centres" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_cost_centres" ON "cost_centres";
CREATE POLICY "tenant_isolation_cost_centres" ON "cost_centres"
  USING ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "cheque_instruments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cheque_instruments" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_cheque_instruments" ON "cheque_instruments";
CREATE POLICY "tenant_isolation_cheque_instruments" ON "cheque_instruments"
  USING ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "petty_cash_imprests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "petty_cash_imprests" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_petty_cash_imprests" ON "petty_cash_imprests";
CREATE POLICY "tenant_isolation_petty_cash_imprests" ON "petty_cash_imprests"
  USING ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK ("school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      accounting_vendors, cost_centres, cheque_instruments, petty_cash_imprests
    TO schoolmitra_app;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      accounting_vendors, cost_centres, cheque_instruments, petty_cash_imprests
    TO authenticated;
  END IF;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      accounting_vendors, cost_centres, cheque_instruments, petty_cash_imprests
    TO app_user;
  END IF;
END $$;

-- Relational RLS hardening for fee_group_heads (scoped through parent fee_groups.school_id)
ALTER TABLE "fee_group_heads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fee_group_heads" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation_fee_group_heads" ON "fee_group_heads";
CREATE POLICY "tenant_isolation_fee_group_heads" ON "fee_group_heads"
  USING (
    EXISTS (
      SELECT 1 FROM "fee_groups" fg
      WHERE fg."id" = "fee_group_heads"."fee_group_id"
        AND fg."school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM "fee_groups" fg
      WHERE fg."id" = "fee_group_heads"."fee_group_id"
        AND fg."school_id" = NULLIF(current_setting('app.current_school_id', true), '')::uuid
    )
  );
