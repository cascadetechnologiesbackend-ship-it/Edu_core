// ─── Accounts Schema ───────────────────────────────────────────────────────────
// Tables: bank_accounts, income_heads, expense_heads, income_vouchers,
//         expense_vouchers, account_ledger_transactions

import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  timestamp,
  numeric,
  varchar,
  index,
  unique,
  uniqueIndex,
  pgEnum,
  date,
  jsonb,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import { schools, users, academicYears } from "./core";

// ─── chart_of_accounts ────────────────────────────────────────────────────────

export const accountClassificationTypeEnum = pgEnum("account_classification_type", [
  "ASSET",
  "LIABILITY",
  "EQUITY",
  "REVENUE",
  "EXPENSE",
]);

export const chartOfAccounts = pgTable(
  "chart_of_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    code: varchar("code", { length: 50 }).notNull(),
    name: text("name").notNull(),
    type: accountClassificationTypeEnum("type").notNull(),
    parentCode: varchar("parent_code", { length: 50 }),
    subGroup: varchar("sub_group", { length: 80 }),
    openingBalance: numeric("opening_balance", { precision: 14, scale: 2 })
      .notNull()
      .default("0"),
    openingBalanceType: varchar("opening_balance_type", { length: 10 })
      .notNull()
      .default("DEBIT"),
    gstApplicability: varchar("gst_applicability", { length: 24 })
      .notNull()
      .default("EXEMPT"),
    hsnSacCode: varchar("hsn_sac_code", { length: 24 }),
    gstRate: numeric("gst_rate", { precision: 5, scale: 2 })
      .notNull()
      .default("0"),
    tdsSection: varchar("tds_section", { length: 24 }),
    isPettyCash: boolean("is_petty_cash").notNull().default(false),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    isSystem: boolean("is_system").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolCodeUnique: unique("chart_of_accounts_school_code_unique").on(
      t.schoolId,
      t.code,
    ),
    schoolTypeIdx: index("chart_of_accounts_school_type_idx").on(
      t.schoolId,
      t.type,
    ),
  }),
);

// ─── bank_accounts ────────────────────────────────────────────────────────────

export const bankAccounts = pgTable(
  "bank_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    bankName: text("bank_name").notNull(),
    accountName: text("account_name").notNull(),
    accountNumber: text("account_number").notNull(),
    ifscCode: varchar("ifsc_code", { length: 20 }),
    branchName: text("branch_name"),
    openingBalance: numeric("opening_balance", { precision: 14, scale: 2 })
      .notNull()
      .default("0"),
    currentBalance: numeric("current_balance", { precision: 14, scale: 2 })
      .notNull()
      .default("0"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    schoolIdx: index("bank_accounts_school_idx").on(t.schoolId),
    schoolAccountUnique: unique("bank_accounts_school_acc_unique").on(
      t.schoolId,
      t.accountNumber,
    ),
  }),
);

// ─── income_heads ─────────────────────────────────────────────────────────────

export const incomeHeads = pgTable(
  "income_heads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    code: varchar("code", { length: 20 }),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    schoolIdx: index("income_heads_school_idx").on(t.schoolId),
    schoolNameUnique: unique("income_heads_school_name_unique").on(
      t.schoolId,
      t.name,
    ),
  }),
);

// ─── expense_heads ────────────────────────────────────────────────────────────

export const expenseHeads = pgTable(
  "expense_heads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    code: varchar("code", { length: 20 }),
    description: text("description"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    schoolIdx: index("expense_heads_school_idx").on(t.schoolId),
    schoolNameUnique: unique("expense_heads_school_name_unique").on(
      t.schoolId,
      t.name,
    ),
  }),
);

// ─── income_vouchers ──────────────────────────────────────────────────────────

export const incomeVouchers = pgTable(
  "income_vouchers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    voucherNumber: text("voucher_number").notNull(),
    incomeHeadId: uuid("income_head_id")
      .notNull()
      .references(() => incomeHeads.id, { onDelete: "restrict" }),
    bankAccountId: uuid("bank_account_id").references(() => bankAccounts.id, {
      onDelete: "set null",
    }),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    paymentMode: text("payment_mode").notNull().default("CASH"),
    paymentSource: text("payment_source"),
    transactionReference: text("transaction_reference"),
    receiptAttachmentS3Key: text("receipt_attachment_s3_key"),
    entryDate: timestamp("entry_date", { withTimezone: true })
      .notNull()
      .defaultNow(),
    remarks: text("remarks"),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolIdx: index("income_vouchers_school_idx").on(t.schoolId),
    voucherNumUnique: unique("income_vouchers_num_unique").on(
      t.schoolId,
      t.voucherNumber,
    ),
    dateIdx: index("income_vouchers_date_idx").on(t.entryDate),
  }),
);

// ─── expense_vouchers ─────────────────────────────────────────────────────────

export const expenseVouchers = pgTable(
  "expense_vouchers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    voucherNumber: text("voucher_number").notNull(),
    expenseHeadId: uuid("expense_head_id")
      .notNull()
      .references(() => expenseHeads.id, { onDelete: "restrict" }),
    bankAccountId: uuid("bank_account_id").references(() => bankAccounts.id, {
      onDelete: "set null",
    }),
    vendorName: text("vendor_name"),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    paymentMode: text("payment_mode").notNull().default("CASH"),
    transactionReference: text("transaction_reference"),
    invoiceAttachmentS3Key: text("invoice_attachment_s3_key"),
    entryDate: timestamp("entry_date", { withTimezone: true })
      .notNull()
      .defaultNow(),
    status: text("status").notNull().default("APPROVED"), // PENDING, APPROVED, REJECTED, PAID
    approvedById: uuid("approved_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    remarks: text("remarks"),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolIdx: index("expense_vouchers_school_idx").on(t.schoolId),
    voucherNumUnique: unique("expense_vouchers_num_unique").on(
      t.schoolId,
      t.voucherNumber,
    ),
    dateIdx: index("expense_vouchers_date_idx").on(t.entryDate),
    statusIdx: index("expense_vouchers_status_idx").on(t.status),
  }),
);

// ─── account_ledger_transactions ──────────────────────────────────────────────

export const accountLedgerTransactions = pgTable(
  "account_ledger_transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    transactionNumber: text("transaction_number").notNull(),
    sourceType: text("source_type").notNull(), // FEE_COLLECTION, INCOME_VOUCHER, EXPENSE_VOUCHER, OPENING_BALANCE, MANUAL_ADJUSTMENT
    sourceId: uuid("source_id"),
    voucherId: uuid("voucher_id").references(() => vouchers.id, {
      onDelete: "restrict",
    }),
    voucherLineId: uuid("voucher_line_id").references(() => voucherLines.id, {
      onDelete: "restrict",
    }),
    bankAccountId: uuid("bank_account_id").references(() => bankAccounts.id, {
      onDelete: "set null",
    }),
    transactionType: text("transaction_type").notNull(), // CREDIT, DEBIT
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    balanceAfter: numeric("balance_after", { precision: 14, scale: 2 })
      .notNull()
      .default("0"),
    debitAccountId: uuid("debit_account_id").references(
      () => chartOfAccounts.id,
      { onDelete: "set null" },
    ),
    creditAccountId: uuid("credit_account_id").references(
      () => chartOfAccounts.id,
      { onDelete: "set null" },
    ),
    description: text("description"),
    bankReconciliationStatus: text("bank_reconciliation_status")
      .notNull()
      .default("UNRECONCILED"), // 'UNRECONCILED' | 'RECONCILED' | 'DISPUTED'
    bankReconciledAt: timestamp("bank_reconciled_at", { withTimezone: true }),
    bankReconciledById: uuid("bank_reconciled_by_id").references(
      () => users.id,
      { onDelete: "set null" },
    ),
    bankStatementRef: text("bank_statement_ref"),
    transactionDate: timestamp("transaction_date", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolIdx: index("ledger_tx_school_idx").on(t.schoolId),
    dateIdx: index("ledger_tx_date_idx").on(t.transactionDate),
    bankAccIdx: index("ledger_tx_bank_acc_idx").on(t.bankAccountId),
    debitAccIdx: index("ledger_tx_debit_acc_idx").on(t.debitAccountId),
    creditAccIdx: index("ledger_tx_credit_acc_idx").on(t.creditAccountId),
    brsStatusIdx: index("ledger_tx_brs_status_idx").on(
      t.schoolId,
      t.bankAccountId,
      t.bankReconciliationStatus,
    ),
  }),
);

// ─── Relations ────────────────────────────────────────────────────────────────

export const bankAccountsRelations = relations(bankAccounts, ({ one, many }) => ({
  school: one(schools, {
    fields: [bankAccounts.schoolId],
    references: [schools.id],
  }),
  incomeVouchers: many(incomeVouchers),
  expenseVouchers: many(expenseVouchers),
  ledgerTransactions: many(accountLedgerTransactions),
}));

export const incomeHeadsRelations = relations(incomeHeads, ({ one, many }) => ({
  school: one(schools, {
    fields: [incomeHeads.schoolId],
    references: [schools.id],
  }),
  vouchers: many(incomeVouchers),
}));

export const expenseHeadsRelations = relations(expenseHeads, ({ one, many }) => ({
  school: one(schools, {
    fields: [expenseHeads.schoolId],
    references: [schools.id],
  }),
  vouchers: many(expenseVouchers),
}));

export const incomeVouchersRelations = relations(incomeVouchers, ({ one }) => ({
  school: one(schools, {
    fields: [incomeVouchers.schoolId],
    references: [schools.id],
  }),
  incomeHead: one(incomeHeads, {
    fields: [incomeVouchers.incomeHeadId],
    references: [incomeHeads.id],
  }),
  bankAccount: one(bankAccounts, {
    fields: [incomeVouchers.bankAccountId],
    references: [bankAccounts.id],
  }),
  createdBy: one(users, {
    fields: [incomeVouchers.createdById],
    references: [users.id],
  }),
}));

export const expenseVouchersRelations = relations(expenseVouchers, ({ one }) => ({
  school: one(schools, {
    fields: [expenseVouchers.schoolId],
    references: [schools.id],
  }),
  expenseHead: one(expenseHeads, {
    fields: [expenseVouchers.expenseHeadId],
    references: [expenseHeads.id],
  }),
  bankAccount: one(bankAccounts, {
    fields: [expenseVouchers.bankAccountId],
    references: [bankAccounts.id],
  }),
  createdBy: one(users, {
    fields: [expenseVouchers.createdById],
    references: [users.id],
  }),
  approvedBy: one(users, {
    fields: [expenseVouchers.approvedById],
    references: [users.id],
  }),
}));

export const chartOfAccountsRelations = relations(chartOfAccounts, ({ one, many }) => ({
  school: one(schools, {
    fields: [chartOfAccounts.schoolId],
    references: [schools.id],
  }),
  debitTransactions: many(accountLedgerTransactions, {
    relationName: "debitAccount",
  }),
  creditTransactions: many(accountLedgerTransactions, {
    relationName: "creditAccount",
  }),
}));

export const accountLedgerTransactionsRelations = relations(
  accountLedgerTransactions,
  ({ one }) => ({
    school: one(schools, {
      fields: [accountLedgerTransactions.schoolId],
      references: [schools.id],
    }),
    bankAccount: one(bankAccounts, {
      fields: [accountLedgerTransactions.bankAccountId],
      references: [bankAccounts.id],
    }),
    debitAccount: one(chartOfAccounts, {
      fields: [accountLedgerTransactions.debitAccountId],
      references: [chartOfAccounts.id],
      relationName: "debitAccount",
    }),
    creditAccount: one(chartOfAccounts, {
      fields: [accountLedgerTransactions.creditAccountId],
      references: [chartOfAccounts.id],
      relationName: "creditAccount",
    }),
    createdBy: one(users, {
      fields: [accountLedgerTransactions.createdById],
      references: [users.id],
    }),
    bankReconciledBy: one(users, {
      fields: [accountLedgerTransactions.bankReconciledById],
      references: [users.id],
    }),
    voucher: one(vouchers, {
      fields: [accountLedgerTransactions.voucherId],
      references: [vouchers.id],
    }),
    voucherLine: one(voucherLines, {
      fields: [accountLedgerTransactions.voucherLineId],
      references: [voucherLines.id],
    }),
  }),
);

// ─── WP10a: Fiscal Periods, Vouchers, Voucher Lines ───────────────────────────

export const voucherTypeEnum = pgEnum("voucher_type", [
  "RECEIPT",
  "PAYMENT",
  "CONTRA",
  "JOURNAL",
  "CREDIT_NOTE",
  "DEBIT_NOTE",
  "SALES",
  "PURCHASE",
]);

export const voucherPartyTypeEnum = pgEnum("voucher_party_type", [
  "STUDENT",
  "VENDOR",
  "STAFF",
  "GOVERNMENT_RTE",
  "OTHER",
]);

export const voucherStatusEnum = pgEnum("voucher_status", [
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "REJECTED",
  "POSTED",
  "CANCELLED",
]);

export const voucherSourceTypeEnum = pgEnum("voucher_source_type", [
  "MANUAL",
  "FEE_PAYMENT",
  "PAYROLL",
  "REFUND",
  "TC_SETTLEMENT",
  "BOARD_EXAM_FEE",
  "RTE_REIMBURSEMENT",
  "LIBRARY_FINE",
  "INVENTORY",
  "LATE_FEE_ACCRUAL",
  "ADJUSTMENT",
]);

export const fiscalPeriodStatusEnum = pgEnum("fiscal_period_status", [
  "OPEN",
  "LOCKED",
]);

export const fiscalPeriods = pgTable(
  "fiscal_periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    financialYearStart: date("financial_year_start").notNull(),
    financialYearEnd: date("financial_year_end").notNull(),
    status: fiscalPeriodStatusEnum("status").notNull().default("OPEN"),
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedById: uuid("locked_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    lockReason: text("lock_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolRangeUnique: uniqueIndex("fiscal_periods_school_range_uidx").on(
      t.schoolId,
      t.financialYearStart,
      t.financialYearEnd,
    ),
    schoolStatusIdx: index("fiscal_periods_school_status_idx").on(
      t.schoolId,
      t.status,
    ),
  }),
);

// ─── Tally ERP School Masters: Vendors (Sundry Creditors) & Cost Centres ──────

export const accountingVendors = pgTable(
  "accounting_vendors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    vendorCode: varchar("vendor_code", { length: 40 }).notNull(),
    name: text("name").notNull(),
    legalName: text("legal_name"),
    category: varchar("category", { length: 40 }).notNull().default("SUPPLIER"),
    gstin: varchar("gstin", { length: 20 }),
    pan: varchar("pan", { length: 16 }),
    tdsApplicable: boolean("tds_applicable").notNull().default(false),
    defaultTdsSection: varchar("default_tds_section", { length: 24 }),
    defaultTdsRate: numeric("default_tds_rate", { precision: 5, scale: 2 })
      .notNull()
      .default("0"),
    creditDays: integer("credit_days").notNull().default(30),
    contactPhone: text("contact_phone"),
    contactEmail: text("contact_email"),
    bankAccountNumber: text("bank_account_number"),
    bankIfsc: varchar("bank_ifsc", { length: 20 }),
    openingBalance: numeric("opening_balance", { precision: 14, scale: 2 })
      .notNull()
      .default("0"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    schoolVendorCodeUnique: uniqueIndex("accounting_vendors_school_code_uidx").on(
      t.schoolId,
      t.vendorCode,
    ),
    schoolIdx: index("accounting_vendors_school_idx").on(t.schoolId),
  }),
);

export const costCentres = pgTable(
  "cost_centres",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    code: varchar("code", { length: 40 }).notNull(),
    name: text("name").notNull(),
    category: varchar("category", { length: 32 }).notNull().default("DEPARTMENT"),
    parentId: uuid("parent_id").references((): AnyPgColumn => costCentres.id, {
      onDelete: "set null",
    }),
    linkedClassId: uuid("linked_class_id"),
    linkedRouteId: uuid("linked_route_id"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolCostCodeUnique: uniqueIndex("cost_centres_school_code_uidx").on(
      t.schoolId,
      t.code,
    ),
    schoolCategoryIdx: index("cost_centres_school_category_idx").on(
      t.schoolId,
      t.category,
    ),
  }),
);

export const vouchers = pgTable(
  "vouchers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id").references(() => academicYears.id, {
      onDelete: "set null",
    }),
    voucherType: voucherTypeEnum("voucher_type").notNull(),
    voucherNumber: text("voucher_number").notNull(),
    voucherDate: date("voucher_date").notNull(),
    narration: text("narration").notNull(),
    partyType: voucherPartyTypeEnum("party_type"),
    partyId: uuid("party_id"),
    bankAccountId: uuid("bank_account_id").references(() => bankAccounts.id, {
      onDelete: "set null",
    }),
    costCentreId: uuid("cost_centre_id").references(() => costCentres.id, {
      onDelete: "set null",
    }),
    billReference: varchar("bill_reference", { length: 100 }),
    isPostDated: boolean("is_post_dated").notNull().default(false),
    pdcDate: date("pdc_date"),
    instrumentNumber: varchar("instrument_number", { length: 64 }),
    instrumentDate: date("instrument_date"),
    instrumentStatus: varchar("instrument_status", { length: 24 })
      .notNull()
      .default("NONE"),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    tdsRate: numeric("tds_rate", { precision: 5, scale: 2 })
      .notNull()
      .default("0"),
    status: voucherStatusEnum("status").notNull().default("DRAFT"),
    sourceType: voucherSourceTypeEnum("source_type").notNull().default("MANUAL"),
    sourceId: uuid("source_id"),
    reversedVoucherId: uuid("reversed_voucher_id").references(
      (): AnyPgColumn => vouchers.id,
      { onDelete: "restrict" },
    ),
    attachments: jsonb("attachments").$type<unknown[]>().notNull().default([]),
    preparedById: uuid("prepared_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    approvedById: uuid("approved_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rejectionReason: text("rejection_reason"),
    ledgerTransactionId: uuid("ledger_transaction_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolTypeNumberUnique: uniqueIndex("vouchers_school_type_number_uidx").on(
      t.schoolId,
      t.voucherType,
      t.voucherNumber,
    ),
    sourceIdempotencyUnique: uniqueIndex("vouchers_source_idempotency_uidx")
      .on(t.schoolId, t.sourceType, t.sourceId, t.voucherType)
      .where(sql`source_id IS NOT NULL AND source_type <> 'MANUAL'`),
    reversedVoucherUnique: uniqueIndex("vouchers_reversed_voucher_uidx")
      .on(t.schoolId, t.reversedVoucherId)
      .where(sql`reversed_voucher_id IS NOT NULL`),
    schoolDateStatusIdx: index("vouchers_school_date_status_idx").on(
      t.schoolId,
      t.voucherDate,
      t.status,
    ),
  }),
);

export const voucherLines = pgTable(
  "voucher_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    voucherId: uuid("voucher_id")
      .notNull()
      .references(() => vouchers.id, { onDelete: "cascade" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => chartOfAccounts.id, { onDelete: "restrict" }),
    costCentreId: uuid("cost_centre_id").references(() => costCentres.id, {
      onDelete: "set null",
    }),
    debitAmount: numeric("debit_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
    creditAmount: numeric("credit_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
    taxRate: numeric("tax_rate", { precision: 5, scale: 2 })
      .notNull()
      .default("0"),
    taxAmount: numeric("tax_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
    particulars: text("particulars"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    voucherIdx: index("voucher_lines_voucher_idx").on(t.voucherId),
    schoolAccountIdx: index("voucher_lines_school_account_idx").on(
      t.schoolId,
      t.accountId,
    ),
  }),
);

export const fiscalPeriodsRelations = relations(fiscalPeriods, ({ one }) => ({
  school: one(schools, {
    fields: [fiscalPeriods.schoolId],
    references: [schools.id],
  }),
  lockedBy: one(users, {
    fields: [fiscalPeriods.lockedById],
    references: [users.id],
  }),
}));

export const accountingVendorsRelations = relations(
  accountingVendors,
  ({ one }) => ({
    school: one(schools, {
      fields: [accountingVendors.schoolId],
      references: [schools.id],
    }),
  }),
);

export const costCentresRelations = relations(costCentres, ({ one, many }) => ({
  school: one(schools, {
    fields: [costCentres.schoolId],
    references: [schools.id],
  }),
  parent: one(costCentres, {
    fields: [costCentres.parentId],
    references: [costCentres.id],
    relationName: "parentCostCentre",
  }),
  children: many(costCentres, { relationName: "parentCostCentre" }),
}));

export const vouchersRelations = relations(vouchers, ({ one, many }) => ({
  school: one(schools, {
    fields: [vouchers.schoolId],
    references: [schools.id],
  }),
  academicYear: one(academicYears, {
    fields: [vouchers.academicYearId],
    references: [academicYears.id],
  }),
  bankAccount: one(bankAccounts, {
    fields: [vouchers.bankAccountId],
    references: [bankAccounts.id],
  }),
  costCentre: one(costCentres, {
    fields: [vouchers.costCentreId],
    references: [costCentres.id],
  }),
  preparedBy: one(users, {
    fields: [vouchers.preparedById],
    references: [users.id],
  }),
  approvedBy: one(users, {
    fields: [vouchers.approvedById],
    references: [users.id],
  }),
  lines: many(voucherLines),
  ledgerTransactions: many(accountLedgerTransactions),
}));

export const voucherLinesRelations = relations(voucherLines, ({ one }) => ({
  school: one(schools, {
    fields: [voucherLines.schoolId],
    references: [schools.id],
  }),
  voucher: one(vouchers, {
    fields: [voucherLines.voucherId],
    references: [vouchers.id],
  }),
  account: one(chartOfAccounts, {
    fields: [voucherLines.accountId],
    references: [chartOfAccounts.id],
  }),
  costCentre: one(costCentres, {
    fields: [voucherLines.costCentreId],
    references: [costCentres.id],
  }),
}));

// ─── WP10b: Bank Reconciliation Items & Budgets ───────────────────────────────

export const bankReconciliationItems = pgTable(
  "bank_reconciliation_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    bankAccountId: uuid("bank_account_id")
      .notNull()
      .references(() => bankAccounts.id, { onDelete: "cascade" }),
    statementDate: date("statement_date").notNull(),
    reference: text("reference"),
    description: text("description").notNull(),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    direction: text("direction").notNull(), // 'CREDIT' | 'DEBIT'
    statementLineHash: text("statement_line_hash").notNull(),
    ledgerTransactionId: uuid("ledger_transaction_id").references(
      () => accountLedgerTransactions.id,
      { onDelete: "set null" },
    ),
    matchedAt: timestamp("matched_at", { withTimezone: true }),
    matchedById: uuid("matched_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolLedgerUnique: uniqueIndex("bank_reconciliation_items_school_ledger_uidx")
      .on(t.schoolId, t.ledgerTransactionId)
      .where(sql`ledger_transaction_id IS NOT NULL`),
    dedupUnique: uniqueIndex("bank_reconciliation_items_dedup_uidx").on(
      t.schoolId,
      t.bankAccountId,
      t.statementLineHash,
    ),
    schoolBankDateIdx: index("bank_reconciliation_items_school_bank_date_idx").on(
      t.schoolId,
      t.bankAccountId,
      t.statementDate,
    ),
  }),
);

export const budgets = pgTable(
  "budgets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id, { onDelete: "restrict" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => chartOfAccounts.id, { onDelete: "restrict" }),
    budgetAmount: numeric("budget_amount", { precision: 12, scale: 2 })
      .notNull()
      .default("0"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolYearAccountUnique: uniqueIndex("budgets_school_year_account_uidx").on(
      t.schoolId,
      t.academicYearId,
      t.accountId,
    ),
  }),
);

export const bankReconciliationItemsRelations = relations(
  bankReconciliationItems,
  ({ one }) => ({
    school: one(schools, {
      fields: [bankReconciliationItems.schoolId],
      references: [schools.id],
    }),
    bankAccount: one(bankAccounts, {
      fields: [bankReconciliationItems.bankAccountId],
      references: [bankAccounts.id],
    }),
    ledgerTransaction: one(accountLedgerTransactions, {
      fields: [bankReconciliationItems.ledgerTransactionId],
      references: [accountLedgerTransactions.id],
    }),
    matchedBy: one(users, {
      fields: [bankReconciliationItems.matchedById],
      references: [users.id],
    }),
  }),
);

export const budgetsRelations = relations(budgets, ({ one }) => ({
  school: one(schools, {
    fields: [budgets.schoolId],
    references: [schools.id],
  }),
  academicYear: one(academicYears, {
    fields: [budgets.academicYearId],
    references: [academicYears.id],
  }),
  account: one(chartOfAccounts, {
    fields: [budgets.accountId],
    references: [chartOfAccounts.id],
  }),
}));

// ─── Cheque Instruments & Post-Dated Cheques (PDC) ───────────────────────────

export const chequeInstruments = pgTable(
  "cheque_instruments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    direction: varchar("direction", { length: 24 }).notNull(), // INWARD_FEE | OUTWARD_EXPENSE
    chequeNumber: varchar("cheque_number", { length: 64 }).notNull(),
    chequeDate: date("cheque_date").notNull(),
    isPostDated: boolean("is_post_dated").notNull().default(false),
    bankName: text("bank_name"),
    drawnOnBank: text("drawn_on_bank"),
    amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
    partyType: varchar("party_type", { length: 32 }),
    partyId: uuid("party_id"),
    partyName: text("party_name"),
    studentFeeInvoiceIds: jsonb("student_fee_invoice_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    bankAccountId: uuid("bank_account_id").references(() => bankAccounts.id, {
      onDelete: "set null",
    }),
    voucherId: uuid("voucher_id").references(() => vouchers.id, {
      onDelete: "set null",
    }),
    paymentId: uuid("payment_id"),
    status: varchar("status", { length: 24 }).notNull().default("DEPOSITED"), // POST_DATED | DEPOSITED | CLEARED | BOUNCED | CANCELLED
    depositedAt: timestamp("deposited_at", { withTimezone: true }),
    clearedAt: timestamp("cleared_at", { withTimezone: true }),
    bouncedAt: timestamp("bounced_at", { withTimezone: true }),
    bounceReason: text("bounce_reason"),
    bankChargesPaise: integer("bank_charges_paise").notNull().default(0),
    bouncePenaltyInvoiceId: uuid("bounce_penalty_invoice_id"),
    createdById: uuid("created_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolStatusDateIdx: index("cheque_instruments_school_status_date_idx").on(
      t.schoolId,
      t.status,
      t.chequeDate,
    ),
    schoolChequeNumberIdx: index("cheque_instruments_school_num_idx").on(
      t.schoolId,
      t.chequeNumber,
    ),
  }),
);

export const chequeInstrumentsRelations = relations(
  chequeInstruments,
  ({ one }) => ({
    school: one(schools, {
      fields: [chequeInstruments.schoolId],
      references: [schools.id],
    }),
    bankAccount: one(bankAccounts, {
      fields: [chequeInstruments.bankAccountId],
      references: [bankAccounts.id],
    }),
    voucher: one(vouchers, {
      fields: [chequeInstruments.voucherId],
      references: [vouchers.id],
    }),
    createdBy: one(users, {
      fields: [chequeInstruments.createdById],
      references: [users.id],
    }),
  }),
);

// ─── Petty Cash Imprest Control ───────────────────────────────────────────────

export const pettyCashImprests = pgTable(
  "petty_cash_imprests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    custodianUserId: uuid("custodian_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    custodianName: text("custodian_name").notNull(),
    coaAccountId: uuid("coa_account_id")
      .notNull()
      .references(() => chartOfAccounts.id, { onDelete: "restrict" }),
    floatLimit: numeric("float_limit", { precision: 12, scale: 2 })
      .notNull()
      .default("5000.00"),
    currentBalance: numeric("current_balance", { precision: 12, scale: 2 })
      .notNull()
      .default("0.00"),
    lastReplenishedAt: timestamp("last_replenished_at", { withTimezone: true }),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolIdx: index("petty_cash_imprests_school_idx").on(t.schoolId),
  }),
);

export const pettyCashImprestsRelations = relations(
  pettyCashImprests,
  ({ one }) => ({
    school: one(schools, {
      fields: [pettyCashImprests.schoolId],
      references: [schools.id],
    }),
    custodian: one(users, {
      fields: [pettyCashImprests.custodianUserId],
      references: [users.id],
    }),
    coaAccount: one(chartOfAccounts, {
      fields: [pettyCashImprests.coaAccountId],
      references: [chartOfAccounts.id],
    }),
  }),
);
