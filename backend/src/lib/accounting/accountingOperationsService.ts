import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { withTenant } from "@schoolmitra/database";
import {
  accountLedgerTransactions,
  bankAccounts,
  chartOfAccounts,
  expenseHeads,
  expenseVouchers,
  incomeHeads,
  incomeVouchers,
} from "@schoolmitra/database/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { logFeeAuditEvent } from "@/lib/auditLogger";
import { invalidateFinanceTags } from "@/lib/financeCache";
import {
  createManualVoucher,
  editDraftVoucher,
  approveManualVoucher,
  clearPostDatedVoucher,
  rejectManualVoucher,
  cancelPostedVoucher,
  postSystemVoucher,
} from "@/lib/voucherPostingService";
import {
  autoMatchBankStatementItems,
  importBankStatementLines,
  manualMatchBankStatementItem,
  parseBankStatementBuffer,
  postBrsAdjustmentVoucher,
} from "@/lib/bankReconciliationService";
import { executeYearEndClosing } from "@/lib/yearEndClosingService";
import {
  assertAcademicYearNotLocked,
  createCustomLedgerAccount,
  updateLedgerAccount,
  getOpeningBalanceEquityChartAccountId,
  getBankAccountChartAccountId,
  getCashMainChartAccountId,
  getExpenseHeadChartAccountId,
  getIncomeHeadChartAccountId,
  getGatewayFeesExpenseChartAccountId,
} from "@/lib/chartOfAccountsEngine";
import { postManualOpeningBalance } from "@/lib/openingBalanceService";
import {
  createAccountingVendor,
  updateAccountingVendor,
  createCostCentre,
  toggleCostCentreStatus,
  upsertBudgetAllocation,
  deleteBudgetAllocation,
} from "@/lib/tallyMastersService";
import {
  recordChequeInstrument,
  depositChequeInstrument,
  clearChequeInstrument,
  bounceChequeInstrument,
  replenishPettyCashFromBank,
  recordPettyCashVoucher,
  updatePettyCashSettings,
} from "@/lib/chequeAndPettyCashService";
import {
  updateSchoolAccountingSettings,
  postFixedAssetDepreciationVoucher,
  postPurchaseOrderOrAssetVoucher,
  postRteClaimSettlementVoucher,
  type FeeAccountingMode,
} from "@/lib/erpAccountingPostingService";
import {
  createManualVoucherSchema,
  updateDraftVoucherSchema,
  type CreateManualVoucherInput,
  type UpdateDraftVoucherInput,
} from "@schoolmitra/validators";

export interface BankStatementRowInput {
  id: string;
  date: string;
  description: string;
  refNumber: string;
  withdrawal: number;
  deposit: number;
  balance: number;
}

export interface MatchedResultItem {
  statementRow: BankStatementRowInput;
  status: "MATCHED" | "AMBIGUOUS" | "UNMATCHED";
  persisted?: boolean;
  matchedTx?: {
    id: string;
    transactionNumber: string;
    amount: string;
    transactionType: string;
    description: string | null;
    transactionDate: string;
  } | undefined;
  suggestions?: {
    id: string;
    transactionNumber: string;
    amount: string;
    transactionType: string;
    description: string | null;
    transactionDate: string;
  }[] | undefined;
}

export interface BrsReconciliationCounts {
  reconciled: number;
  unreconciled: number;
  disputed: number;
}

export interface JournalVoucherListItem {
  id: string;
  transactionNumber: string;
  sourceType: string;
  transactionType: string;
  amount: string;
  debitAccountName: string;
  debitAccountCode: string;
  creditAccountName: string;
  creditAccountCode: string;
  description: string | null;
  transactionDate: string;
}

export interface JVRowInput {
  accountId: string;
  type: "DEBIT" | "CREDIT";
  amount: number;
}

export async function createManualVoucherForActor(input: CreateManualVoucherInput) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const parsed = createManualVoucherSchema.parse(input);
  const res = await createManualVoucher(
    school.id,
    {
      academicYearId: parsed.academicYearId ?? null,
      voucherType: parsed.voucherType,
      voucherDate: parsed.voucherDate,
      narration: parsed.narration,
      partyType: parsed.partyType ?? null,
      partyId: parsed.partyId ?? null,
      amount: parsed.amount,
      tdsRate: parsed.tdsRate,
      bankAccountId: parsed.bankAccountId ?? null,
      costCentreId: parsed.costCentreId ?? null,
      billReference: parsed.billReference ?? null,
      isPostDated: parsed.isPostDated,
      pdcDate: parsed.pdcDate ?? null,
      instrumentNumber: parsed.instrumentNumber ?? null,
      instrumentDate: parsed.instrumentDate ?? null,
      submitForApproval: parsed.submitForApproval,
      attachments: parsed.attachments,
      lines: parsed.lines.map((l) => ({
        accountId: l.accountId,
        costCentreId: l.costCentreId ?? parsed.costCentreId ?? null,
        debitAmount: l.debitAmount,
        creditAmount: l.creditAmount,
        taxRate: l.taxRate,
        taxAmount: l.taxAmount,
        particulars: l.particulars ?? null,
      })),
    },
    {
      userId: ctx.userId,
      email: ctx.email || "accountant@schoolmitra.internal",
      role: ctx.role,
    },
  );
  if (
    res.voucher.status !== "DRAFT" &&
    (parsed.instrumentNumber || parsed.isPostDated)
  ) {
    await recordChequeInstrument(school.id, {
      direction: parsed.voucherType === "RECEIPT" ? "INWARD_FEE" : "OUTWARD_EXPENSE",
      chequeNumber: parsed.instrumentNumber || res.voucher.voucherNumber,
      chequeDate:
        parsed.isPostDated && parsed.pdcDate
          ? parsed.pdcDate
          : parsed.instrumentDate || parsed.voucherDate,
      isPostDated: parsed.isPostDated,
      amount: parsed.amount,
      partyType: parsed.partyType ?? null,
      partyId: parsed.partyId ?? null,
      partyName: parsed.narration.slice(0, 80),
      bankAccountId: parsed.bankAccountId ?? null,
      voucherId: res.voucher.id,
      createdById: ctx.userId,
    });
  }
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return {
    success: true as const,
    voucherNumber: res.voucher.voucherNumber,
    status: res.voucher.status,
  };
}

export async function editDraftVoucherForActor(input: UpdateDraftVoucherInput) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const parsed = updateDraftVoucherSchema.parse(input);
  const res = await editDraftVoucher(
    school.id,
    parsed.voucherId,
    {
      academicYearId: parsed.academicYearId ?? null,
      voucherType: parsed.voucherType,
      voucherDate: parsed.voucherDate,
      narration: parsed.narration,
      partyType: parsed.partyType ?? null,
      partyId: parsed.partyId ?? null,
      amount: parsed.amount,
      tdsRate: parsed.tdsRate,
      bankAccountId: parsed.bankAccountId ?? null,
      costCentreId: parsed.costCentreId ?? null,
      billReference: parsed.billReference ?? null,
      isPostDated: parsed.isPostDated,
      pdcDate: parsed.pdcDate ?? null,
      instrumentNumber: parsed.instrumentNumber ?? null,
      instrumentDate: parsed.instrumentDate ?? null,
      submitForApproval: ctx.role === "ACCOUNTANT" ? true : parsed.submitForApproval,
      attachments: parsed.attachments,
      lines: parsed.lines.map((l) => ({
        accountId: l.accountId,
        costCentreId: l.costCentreId ?? parsed.costCentreId ?? null,
        debitAmount: l.debitAmount,
        creditAmount: l.creditAmount,
        taxRate: l.taxRate,
        taxAmount: l.taxAmount,
        particulars: l.particulars ?? null,
      })),
    },
    {
      userId: ctx.userId,
      email: ctx.email || "accountant@schoolmitra.internal",
      role: ctx.role,
    },
  );
  if (
    res.voucher.status !== "DRAFT" &&
    (parsed.instrumentNumber || parsed.isPostDated)
  ) {
    await recordChequeInstrument(school.id, {
      direction: parsed.voucherType === "RECEIPT" ? "INWARD_FEE" : "OUTWARD_EXPENSE",
      chequeNumber: parsed.instrumentNumber || res.voucher.voucherNumber,
      chequeDate:
        parsed.isPostDated && parsed.pdcDate
          ? parsed.pdcDate
          : parsed.instrumentDate || parsed.voucherDate,
      isPostDated: parsed.isPostDated,
      amount: parsed.amount,
      partyType: parsed.partyType ?? null,
      partyId: parsed.partyId ?? null,
      partyName: parsed.narration.slice(0, 80),
      bankAccountId: parsed.bankAccountId ?? null,
      voucherId: res.voucher.id,
      createdById: ctx.userId,
    });
  }
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return {
    success: true as const,
    voucherNumber: res.voucher.voucherNumber,
    status: res.voucher.status,
  };
}

export async function approveVoucherForActor(
  voucherId: string,
  bankAccountId?: string | null,
) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);
  const posted = await approveManualVoucher(
    school.id,
    voucherId,
    {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    },
    bankAccountId,
  );
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, voucherNumber: posted?.voucherNumber };
}

export async function clearPostDatedVoucherForActor(
  voucherId: string,
  clearingDate?: string,
) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);
  const posted = await clearPostDatedVoucher(
    school.id,
    voucherId,
    {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    },
    clearingDate,
  );
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, voucherNumber: posted?.voucherNumber };
}

export async function rejectVoucherForActor(voucherId: string, reason: string) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);
  await rejectManualVoucher(school.id, voucherId, reason, {
    userId: ctx.userId,
    email: ctx.email || "admin@schoolmitra.internal",
    role: ctx.role,
  });
  return { success: true as const };
}

export async function cancelVoucherForActor(voucherId: string, reason: string) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);
  const res = await cancelPostedVoucher(school.id, voucherId, reason, {
    userId: ctx.userId,
    email: ctx.email || "admin@schoolmitra.internal",
    role: ctx.role,
  });
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return {
    success: true as const,
    reversalVoucherNumber: res.reversalVoucher.voucherNumber,
  };
}

export async function importBankStatementForActor(input: {
  bankAccountId: string;
  fileName: string;
  fileBase64: string;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  if (!input.bankAccountId || !input.fileBase64) {
    throw new Error("Select a bank account and statement file.");
  }
  const buf = Buffer.from(input.fileBase64, "base64");
  const parsed = await parseBankStatementBuffer(buf, input.fileName || "statement.csv");
  const res = await importBankStatementLines(school.id, input.bankAccountId, parsed);
  return { success: true as const, ...res };
}

export async function autoMatchBrsForActor(bankAccountId: string) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const res = await autoMatchBankStatementItems(
    school.id,
    bankAccountId,
    ctx.userId,
  );
  return { success: true as const, ...res };
}

export async function manualMatchBrsForActor(
  itemId: string,
  ledgerTransactionId: string,
) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  await manualMatchBankStatementItem(
    school.id,
    itemId,
    ledgerTransactionId,
    ctx.userId,
  );
  return { success: true as const };
}

export async function executeYearEndClosingForActor(input: {
  fiscalPeriodId: string;
  nextPeriodStart: string;
  nextPeriodEnd: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
  const school = await requireSchool(ctx);
  const res = await executeYearEndClosing(
    school.id,
    input.fiscalPeriodId,
    input.nextPeriodStart,
    input.nextPeriodEnd,
    {
      userId: ctx.userId,
      email: ctx.email || "principal@schoolmitra.internal",
      role: ctx.role,
    },
  );
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, ...res };
}

export async function createLedgerAccountForActor(input: {
  code: string;
  name: string;
  type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
  subGroup?: string | null | undefined;
  parentCode?: string | null | undefined;
  gstApplicability?: string | undefined;
  hsnSacCode?: string | null | undefined;
  gstRate?: number | undefined;
  tdsSection?: string | null | undefined;
  isPettyCash?: boolean | undefined;
  description?: string | null | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);
  const created = await createCustomLedgerAccount(
    school.id,
    {
      code: input.code,
      name: input.name,
      type: input.type,
      ...(input.subGroup !== undefined ? { subGroup: input.subGroup } : {}),
      ...(input.parentCode !== undefined ? { parentCode: input.parentCode } : {}),
      ...(input.gstApplicability !== undefined
        ? { gstApplicability: input.gstApplicability }
        : {}),
      ...(input.hsnSacCode !== undefined ? { hsnSacCode: input.hsnSacCode } : {}),
      ...(input.gstRate !== undefined ? { gstRate: input.gstRate } : {}),
      ...(input.tdsSection !== undefined ? { tdsSection: input.tdsSection } : {}),
      ...(input.isPettyCash !== undefined ? { isPettyCash: input.isPettyCash } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
    },
    {
      userId: ctx.userId,
      email: ctx.email || "accountant@schoolmitra.internal",
      role: ctx.role,
    },
  );
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, account: created };
}

export async function updateLedgerAccountForActor(
  accountId: string,
  input: {
    name?: string | undefined;
    subGroup?: string | null | undefined;
    parentCode?: string | null | undefined;
    gstApplicability?: string | undefined;
    hsnSacCode?: string | null | undefined;
    gstRate?: number | undefined;
    tdsSection?: string | null | undefined;
    isPettyCash?: boolean | undefined;
    description?: string | null | undefined;
    isActive?: boolean | undefined;
  },
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  const payload = Object.fromEntries(
    Object.entries(input).filter(([, v]) => v !== undefined),
  ) as Parameters<typeof updateLedgerAccount>[2];
  const updated = await updateLedgerAccount(school.id, accountId, payload, {
    userId: ctx.userId,
    email: ctx.email || "admin@schoolmitra.internal",
    role: ctx.role,
  });
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, account: updated };
}

export async function postOpeningBalancesForActor(input: {
  voucherDate: string;
  narration?: string | undefined;
  entries: Array<{
    accountId: string;
    side: "DEBIT" | "CREDIT";
    amount: number;
  }>;
  autoBalanceWithOpeningEquity?: boolean | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const validEntries = (input.entries || []).filter(
    (e) => e.accountId && Number.isFinite(e.amount) && e.amount > 0,
  );
  if (validEntries.length === 0) {
    throw new Error("Enter at least one opening balance greater than ₹0.00.");
  }

  let totalDrPaise = 0;
  let totalCrPaise = 0;
  const lines = validEntries.map((e) => {
    const paise = Math.round(e.amount * 100);
    if (e.side === "DEBIT") totalDrPaise += paise;
    else totalCrPaise += paise;
    return {
      accountId: e.accountId,
      debitAmount: e.side === "DEBIT" ? (paise / 100).toFixed(2) : "0",
      creditAmount: e.side === "CREDIT" ? (paise / 100).toFixed(2) : "0",
      particulars: "Go-live Opening Balance",
    };
  });

  const diffPaise = totalDrPaise - totalCrPaise;
  if (diffPaise !== 0) {
    if (!input.autoBalanceWithOpeningEquity) {
      throw new Error(
        `Opening balances do not tally (Debits ₹${(totalDrPaise / 100).toFixed(2)} vs Credits ₹${(totalCrPaise / 100).toFixed(2)}). Enable auto-balance with 3000 Opening Balance Equity or adjust entries.`,
      );
    }
    const eqAccountId = await getOpeningBalanceEquityChartAccountId(school.id);
    if (!eqAccountId) {
      throw new Error("3000 Opening Balance Equity account missing.");
    }
    const absDiffStr = (Math.abs(diffPaise) / 100).toFixed(2);
    lines.push({
      accountId: eqAccountId,
      debitAmount: diffPaise < 0 ? absDiffStr : "0",
      creditAmount: diffPaise > 0 ? absDiffStr : "0",
      particulars: "Balancing Offset -> 3000 Opening Balance Equity",
    });
  }

  if (lines.length < 2) {
    throw new Error("Opening balance journal requires at least 2 balanced ledger lines.");
  }

  const res = await postManualOpeningBalance(
    school.id,
    input.voucherDate,
    lines,
    {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    },
    input.narration?.trim() || "Go-live Opening Balance Entry",
  );

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return {
    success: true as const,
    voucherNumber: res.voucher.voucherNumber,
  };
}

export async function createVendorForActor(input: {
  vendorCode: string;
  name: string;
  legalName?: string | null | undefined;
  category?: string | undefined;
  gstin?: string | null | undefined;
  pan?: string | null | undefined;
  tdsApplicable?: boolean | undefined;
  defaultTdsSection?: string | null | undefined;
  defaultTdsRate?: number | undefined;
  creditDays?: number | undefined;
  contactPhone?: string | null | undefined;
  contactEmail?: string | null | undefined;
  bankAccountNumber?: string | null | undefined;
  bankIfsc?: string | null | undefined;
  openingBalance?: number | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);
  const cleanPayload = Object.fromEntries(
    Object.entries(input).filter(([, v]) => v !== undefined),
  ) as Parameters<typeof createAccountingVendor>[1];
  const created = await createAccountingVendor(school.id, cleanPayload, {
    userId: ctx.userId,
    email: ctx.email || "accountant@schoolmitra.internal",
    role: ctx.role,
  });
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, vendor: created };
}

export async function updateVendorForActor(
  vendorId: string,
  input: Partial<{
    name: string;
    legalName: string | null;
    category: string;
    gstin: string | null;
    pan: string | null;
    tdsApplicable: boolean;
    defaultTdsSection: string | null;
    defaultTdsRate: number;
    creditDays: number;
    contactPhone: string | null;
    contactEmail: string | null;
    bankAccountNumber: string | null;
    bankIfsc: string | null;
    isActive: boolean;
  }>,
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);
  const updated = await updateAccountingVendor(school.id, vendorId, input, {
    userId: ctx.userId,
    email: ctx.email || "accountant@schoolmitra.internal",
    role: ctx.role,
  });
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, vendor: updated };
}

export async function createCostCentreForActor(input: {
  code: string;
  name: string;
  category: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);
  const created = await createCostCentre(school.id, input, {
    userId: ctx.userId,
    email: ctx.email || "accountant@schoolmitra.internal",
    role: ctx.role,
  });
  return { success: true as const, costCentre: created };
}

export async function toggleCostCentreForActor(
  costCentreId: string,
  isActive: boolean,
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  await toggleCostCentreStatus(school.id, costCentreId, isActive, {
    userId: ctx.userId,
    email: ctx.email || "admin@schoolmitra.internal",
    role: ctx.role,
  });
  return { success: true as const };
}

export async function upsertBudgetForActor(input: {
  academicYearId: string;
  accountId: string;
  budgetAmount: number;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  const res = await upsertBudgetAllocation(school.id, input, {
    userId: ctx.userId,
    email: ctx.email || "admin@schoolmitra.internal",
    role: ctx.role,
  });
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, ...res };
}

export async function deleteBudgetForActor(
  academicYearId: string,
  accountId: string,
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  await deleteBudgetAllocation(school.id, academicYearId, accountId, {
    userId: ctx.userId,
    email: ctx.email || "admin@schoolmitra.internal",
    role: ctx.role,
  });
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const };
}

export async function getQuickVoucherFormOptionsForActor() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const incomes = await tx.query.incomeHeads.findMany({
      where: and(eq(incomeHeads.schoolId, school.id), eq(incomeHeads.isActive, true)),
      columns: { id: true, name: true },
      orderBy: [asc(incomeHeads.name)],
    });
    const expenses = await tx.query.expenseHeads.findMany({
      where: and(eq(expenseHeads.schoolId, school.id), eq(expenseHeads.isActive, true)),
      columns: { id: true, name: true },
      orderBy: [asc(expenseHeads.name)],
    });
    const banks = await tx.query.bankAccounts.findMany({
      where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
      columns: { id: true, bankName: true, accountName: true, accountNumber: true },
      orderBy: [asc(bankAccounts.bankName)],
    });
    return { incomes, expenses, banks };
  });
  return { success: true as const, ...data };
}

export async function depositChequeForActor(
  chequeId: string,
  bankAccountId: string | null,
) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  await depositChequeInstrument(school.id, chequeId, bankAccountId, {
    userId: ctx.userId,
    email: ctx.email || "accountant@schoolmitra.internal",
    role: ctx.role,
  });
  return { success: true as const };
}

export async function clearChequeForActor(
  chequeId: string,
  clearingDate?: string,
) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  await clearChequeInstrument(
    school.id,
    chequeId,
    {
      userId: ctx.userId,
      email: ctx.email || "accountant@schoolmitra.internal",
      role: ctx.role,
    },
    clearingDate,
  );
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const };
}

export async function bounceChequeForActor(input: {
  chequeId: string;
  reason: string;
  bankCharges?: number | undefined;
  penaltyFeeAmount?: number | undefined;
  penaltyDueDate?: string | undefined;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const res = await bounceChequeInstrument(
    school.id,
    input.chequeId,
    {
      reason: input.reason,
      bankCharges: input.bankCharges,
      penaltyFeeAmount: input.penaltyFeeAmount,
      penaltyDueDate: input.penaltyDueDate,
    },
    {
      userId: ctx.userId,
      email: ctx.email || "accountant@schoolmitra.internal",
      role: ctx.role,
    },
  );
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`, `fin:payments:${school.id}`]);
  return { success: true as const, ...res };
}

export async function replenishPettyCashForActor(input: {
  bankAccountId: string;
  amount: number;
  voucherDate?: string | undefined;
  narration?: string | undefined;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const res = await replenishPettyCashFromBank(school.id, input, {
    userId: ctx.userId,
    email: ctx.email || "accountant@schoolmitra.internal",
    role: ctx.role,
  });
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, ...res };
}

export async function recordPettyCashExpenseForActor(input: {
  expenseAccountId: string;
  amount: number;
  payeeName: string;
  billReference?: string | undefined;
  costCentreId?: string | undefined;
  voucherDate?: string | undefined;
  narration: string;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const res = await recordPettyCashVoucher(school.id, input, {
    userId: ctx.userId,
    email: ctx.email || "accountant@schoolmitra.internal",
    role: ctx.role,
  });
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, ...res };
}

export async function updatePettyCashSettingsForActor(input: {
  floatLimit: number;
  custodianName: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  const res = await updatePettyCashSettings(school.id, input, {
    userId: ctx.userId,
    email: ctx.email || "admin@schoolmitra.internal",
    role: ctx.role,
  });
  return { success: true as const, ...res };
}

export async function postBrsAdjustmentForActor(input: {
  itemId: string;
  contraAccountId: string;
  narration?: string | undefined;
  costCentreId?: string | undefined;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const res = await postBrsAdjustmentVoucher(
    school.id,
    input.itemId,
    {
      contraAccountId: input.contraAccountId,
      narration: input.narration,
      costCentreId: input.costCentreId,
    },
    {
      userId: ctx.userId,
      email: ctx.email || "accountant@schoolmitra.internal",
      role: ctx.role,
    },
  );
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, ...res };
}

export async function updateAccountingSettingsForActor(input: {
  feeAccountingMode: FeeAccountingMode;
  autoPostErpVouchers: boolean;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  const updated = await updateSchoolAccountingSettings(school.id, input, {
    userId: ctx.userId,
    email: ctx.email || "admin@schoolmitra.internal",
    role: ctx.role,
  });
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, settings: updated };
}

export async function runFixedAssetDepreciationForActor(input: {
  runKey: string;
  depreciationAmount: number;
  periodDate?: string | undefined;
  narration?: string | undefined;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const res = await postFixedAssetDepreciationVoucher(
    school.id,
    {
      runKey: input.runKey.trim(),
      depreciationAmount: input.depreciationAmount,
      ...(input.periodDate ? { periodDate: input.periodDate } : {}),
      ...(input.narration ? { narration: input.narration } : {}),
    },
    ctx.userId,
  );
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, ...res };
}

export async function recordAssetOrPurchaseVoucherForActor(input: {
  referenceId: string;
  mode: "PURCHASE_EXPENSE" | "FIXED_ASSET";
  baseAmount: number;
  gstInputAmount?: number | undefined;
  tdsAmount?: number | undefined;
  fixedAssetCode?: "1500" | "1510" | "1520" | "1530" | undefined;
  vendorId?: string | null | undefined;
  vendorName?: string | null | undefined;
  billReference?: string | null | undefined;
  costCentreId?: string | null | undefined;
  narration: string;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const res = await postPurchaseOrderOrAssetVoucher(
    school.id,
    {
      referenceId: input.referenceId.trim(),
      mode: input.mode,
      baseAmount: input.baseAmount,
      ...(input.gstInputAmount !== undefined
        ? { gstInputAmount: input.gstInputAmount }
        : {}),
      ...(input.tdsAmount !== undefined ? { tdsAmount: input.tdsAmount } : {}),
      ...(input.fixedAssetCode ? { fixedAssetCode: input.fixedAssetCode } : {}),
      vendorId: input.vendorId || null,
      vendorName: input.vendorName || null,
      billReference: input.billReference || null,
      costCentreId: input.costCentreId || null,
      narration: input.narration.trim(),
    },
    ctx.userId,
  );
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, ...res };
}

export async function settleRteClaimForActor(input: {
  claimId: string;
  receivedAmount: number;
  bankAccountId?: string | null | undefined;
  referenceNumber?: string | null | undefined;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const res = await postRteClaimSettlementVoucher(
    school.id,
    {
      claimId: input.claimId,
      receivedAmount: input.receivedAmount,
      bankAccountId: input.bankAccountId || null,
      referenceNumber: input.referenceNumber || null,
    },
    ctx.userId,
  );
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`, `fin:concessions:${school.id}`]);
  return { success: true as const, ...res };
}

// ─── Legacy /school/accounts/* Operations ─────────────────────────────────────

export async function createBankAccountForActor(input: {
  bankName: string;
  accountName: string;
  accountNumber: string;
  ifscCode?: string | null | undefined;
  branchName?: string | null | undefined;
  openingBalance?: string | number | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const bankName = input.bankName.trim();
  const accountName = input.accountName.trim();
  const accountNumber = input.accountNumber.trim();
  const ifscCode = input.ifscCode?.trim().toUpperCase() || null;
  const branchName = input.branchName?.trim() || null;
  const openingRaw = String(input.openingBalance ?? "0").trim() || "0";

  if (!bankName || !accountName || !accountNumber) {
    throw new Error("Bank Name, Account Name, and Account Number are required.");
  }

  const parsedOpening = parseFloat(openingRaw);
  if (isNaN(parsedOpening) || parsedOpening < 0) {
    throw new Error("Opening balance must be a valid non-negative number.");
  }

  let createdId = "";

  await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, new Date(), tx);

    const [created] = await tx
      .insert(bankAccounts)
      .values({
        schoolId: school.id,
        bankName,
        accountName,
        accountNumber,
        ifscCode,
        branchName,
        openingBalance: parsedOpening.toFixed(2),
        currentBalance: parsedOpening.toFixed(2),
        isActive: true,
      })
      .returning();

    if (!created) throw new Error("Failed to create bank account.");
    createdId = created.id;

    if (parsedOpening > 0) {
      const debitAccountId = await getBankAccountChartAccountId(school.id, created.id, tx);
      const creditAccountId = await getOpeningBalanceEquityChartAccountId(school.id, tx);

      await postSystemVoucher({
        schoolId: school.id,
        voucherType: "JOURNAL",
        voucherDate: new Date(),
        narration: `Opening balance configured for ${bankName} (${accountNumber})`,
        sourceType: "ADJUSTMENT",
        sourceId: created.id,
        bankAccountId: created.id,
        actorUserId: ctx.userId,
        lines: [
          {
            accountId: debitAccountId,
            debitAmount: parsedOpening.toFixed(2),
            particulars: `Opening Balance ${bankName}`,
          },
          {
            accountId: creditAccountId,
            creditAmount: parsedOpening.toFixed(2),
            particulars: "Opening Balance Equity",
          },
        ],
        tx,
      });
    }

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "CREATE_BANK_ACCOUNT",
      entityType: "BANK_ACCOUNT",
      entityId: created.id,
      newData: {
        bankName,
        accountName,
        accountNumber,
        openingBalance: parsedOpening.toFixed(2),
      },
      reason: `Bank account ${bankName} created with balance ₹${parsedOpening.toFixed(2)}`,
      performedById: ctx.userId,
    });
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, id: createdId };
}

export async function toggleBankAccountStatusForActor(
  id: string,
  isActive: boolean,
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  await withTenant(school.id, async (tx) => {
    await tx
      .update(bankAccounts)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(bankAccounts.id, id), eq(bankAccounts.schoolId, school.id)));

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "TOGGLE_BANK_ACCOUNT_STATUS",
      entityType: "BANK_ACCOUNT",
      entityId: id,
      newData: { isActive },
      reason: `Bank account status toggled to ${isActive ? "ACTIVE" : "INACTIVE"}`,
      performedById: ctx.userId,
    });
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const };
}

export async function createExpenseHeadForActor(input: {
  name: string;
  code?: string | null | undefined;
  description?: string | null | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const name = input.name.trim();
  const code = input.code?.trim().toUpperCase() || null;
  const description = input.description?.trim() || null;

  if (!name) throw new Error("Expense Head name is required.");

  await withTenant(school.id, async (tx) => {
    const [created] = await tx
      .insert(expenseHeads)
      .values({
        schoolId: school.id,
        name,
        code,
        description,
        isActive: true,
      })
      .returning();

    if (created?.id) {
      await getExpenseHeadChartAccountId(school.id, created.id, tx);
    }
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const };
}

export async function toggleExpenseHeadStatusForActor(id: string, isActive: boolean) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  await withTenant(school.id, async (tx) => {
    await tx
      .update(expenseHeads)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(expenseHeads.id, id), eq(expenseHeads.schoolId, school.id)));

    const coaCode = `5010-${id.slice(0, 8).toUpperCase()}`;
    await tx
      .update(chartOfAccounts)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(chartOfAccounts.schoolId, school.id), eq(chartOfAccounts.code, coaCode)));
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const };
}

export async function createExpenseVoucherForActor(input: {
  expenseHeadId: string;
  bankAccountId?: string | null | undefined;
  vendorName?: string | null | undefined;
  amount: string | number;
  paymentMode?: string | undefined;
  transactionReference?: string | null | undefined;
  remarks?: string | null | undefined;
  entryDate?: string | undefined;
  status?: string | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const expenseHeadId = input.expenseHeadId.trim();
  const bankAccountId = input.bankAccountId?.trim() || null;
  const vendorName = input.vendorName?.trim() || null;
  const amountStr = String(input.amount).trim();
  const paymentMode = input.paymentMode?.trim() || "CASH";
  const transactionReference = input.transactionReference?.trim() || null;
  const remarks = input.remarks?.trim() || null;
  const entryDateStr = input.entryDate?.trim();

  const requestedStatus = input.status?.trim() || "APPROVED";
  const status = ctx.role === "ACCOUNTANT" ? "PENDING" : requestedStatus;

  if (!expenseHeadId || !amountStr) {
    throw new Error("Expense Head and Amount are required.");
  }

  const amount = parseFloat(amountStr);
  if (isNaN(amount) || amount <= 0) {
    throw new Error("Amount must be a positive number.");
  }

  const entryDate = entryDateStr ? new Date(entryDateStr) : new Date();
  const randSuffix = crypto.randomInt(1000, 10000);
  const voucherNumber = `EXP-${Date.now().toString().slice(-6)}-${randSuffix}`;

  let createdId = "";

  await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, entryDate, tx);

    const [voucher] = await tx
      .insert(expenseVouchers)
      .values({
        schoolId: school.id,
        voucherNumber,
        expenseHeadId,
        bankAccountId: bankAccountId || null,
        vendorName,
        amount: amount.toFixed(2),
        paymentMode,
        transactionReference,
        entryDate,
        status,
        approvedById: status === "APPROVED" ? ctx.userId : null,
        approvedAt: status === "APPROVED" ? new Date() : null,
        remarks,
        createdById: ctx.userId,
      })
      .returning();

    if (!voucher) throw new Error("Failed to create expense voucher.");
    createdId = voucher.id;

    if (status === "APPROVED") {
      if (bankAccountId) {
        await tx
          .update(bankAccounts)
          .set({
            currentBalance: sql`${bankAccounts.currentBalance} - ${amount.toFixed(2)}`,
            updatedAt: new Date(),
          })
          .where(and(eq(bankAccounts.id, bankAccountId), eq(bankAccounts.schoolId, school.id)));
      }

      const debitAccountId = await getExpenseHeadChartAccountId(school.id, expenseHeadId, tx);
      const creditAccountId = bankAccountId
        ? await getBankAccountChartAccountId(school.id, bankAccountId, tx)
        : await getCashMainChartAccountId(school.id, tx);

      await postSystemVoucher({
        schoolId: school.id,
        voucherType: "PAYMENT",
        voucherDate: entryDate,
        narration: `Disbursement voucher ${voucherNumber} paid to ${vendorName || "Vendor"} via ${paymentMode}`,
        partyType: vendorName ? "VENDOR" : "OTHER",
        sourceType: "ADJUSTMENT",
        sourceId: voucher.id,
        bankAccountId: bankAccountId || null,
        actorUserId: ctx.userId,
        lines: [
          {
            accountId: debitAccountId,
            debitAmount: amount.toFixed(2),
            particulars: `Expense Debit ${voucherNumber}`,
          },
          {
            accountId: creditAccountId,
            creditAmount: amount.toFixed(2),
            particulars: `Disbursement ${voucherNumber}`,
          },
        ],
        tx,
      });

      await logFeeAuditEvent(tx, {
        schoolId: school.id,
        action: "CREATE_EXPENSE_VOUCHER",
        entityType: "EXPENSE_VOUCHER",
        entityId: voucher.id,
        newData: { voucherNumber, amount, vendorName, paymentMode, status },
        reason: remarks || `Disbursement voucher ${voucherNumber} recorded`,
        performedById: ctx.userId,
      });
    } else {
      await logFeeAuditEvent(tx, {
        schoolId: school.id,
        action: "SUBMIT_EXPENSE_VOUCHER",
        entityType: "EXPENSE_VOUCHER",
        entityId: voucher.id,
        newData: { voucherNumber, amount, vendorName, paymentMode, status: "PENDING" },
        reason: remarks || "Disbursement voucher submitted for approval",
        performedById: ctx.userId,
      });
    }
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, id: createdId, voucherNumber };
}

export async function approveExpenseVoucherForActor(voucherId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  await withTenant(school.id, async (tx) => {
    const voucher = await tx.query.expenseVouchers.findFirst({
      where: and(eq(expenseVouchers.id, voucherId), eq(expenseVouchers.schoolId, school.id)),
    });

    if (!voucher) throw new Error("Voucher not found.");
    if (voucher.status === "APPROVED") return;

    if (voucher.createdById && voucher.createdById === ctx.userId) {
      throw new Error(
        "Separation of duties: Voucher submitter cannot approve their own expense voucher.",
      );
    }

    await assertAcademicYearNotLocked(school.id, voucher.entryDate, tx);

    const amount = parseFloat(voucher.amount);

    await tx
      .update(expenseVouchers)
      .set({
        status: "APPROVED",
        approvedById: ctx.userId,
        approvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(expenseVouchers.id, voucherId), eq(expenseVouchers.schoolId, school.id)));

    if (voucher.bankAccountId) {
      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} - ${amount.toFixed(2)}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(bankAccounts.id, voucher.bankAccountId),
            eq(bankAccounts.schoolId, school.id),
          ),
        );
    }

    const debitAccountId = await getExpenseHeadChartAccountId(
      school.id,
      voucher.expenseHeadId,
      tx,
    );
    const creditAccountId = voucher.bankAccountId
      ? await getBankAccountChartAccountId(school.id, voucher.bankAccountId, tx)
      : await getCashMainChartAccountId(school.id, tx);

    await postSystemVoucher({
      schoolId: school.id,
      voucherType: "PAYMENT",
      voucherDate: new Date(),
      narration: `Disbursement voucher ${voucher.voucherNumber} approved and debited`,
      partyType: voucher.vendorName ? "VENDOR" : "OTHER",
      sourceType: "ADJUSTMENT",
      sourceId: voucher.id,
      bankAccountId: voucher.bankAccountId || null,
      actorUserId: ctx.userId,
      lines: [
        {
          accountId: debitAccountId,
          debitAmount: amount.toFixed(2),
          particulars: `Expense Debit ${voucher.voucherNumber}`,
        },
        {
          accountId: creditAccountId,
          creditAmount: amount.toFixed(2),
          particulars: `Disbursement ${voucher.voucherNumber}`,
        },
      ],
      tx,
    });

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "APPROVE_EXPENSE_VOUCHER",
      entityType: "EXPENSE_VOUCHER",
      entityId: voucher.id,
      previousData: { status: "PENDING" },
      newData: { status: "APPROVED", approvedAt: new Date(), debitedAmount: amount },
      reason: "Approved from Accounts Hub / Expense register",
      performedById: ctx.userId,
    });
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const };
}

export async function createIncomeHeadForActor(input: {
  name: string;
  code?: string | null | undefined;
  description?: string | null | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const name = input.name.trim();
  const code = input.code?.trim().toUpperCase() || null;
  const description = input.description?.trim() || null;

  if (!name) throw new Error("Income Head name is required.");

  await withTenant(school.id, async (tx) => {
    const [created] = await tx
      .insert(incomeHeads)
      .values({
        schoolId: school.id,
        name,
        code,
        description,
        isActive: true,
      })
      .returning();

    if (created?.id) {
      await getIncomeHeadChartAccountId(school.id, created.id, tx);
    }
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const };
}

export async function toggleIncomeHeadStatusForActor(id: string, isActive: boolean) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  await withTenant(school.id, async (tx) => {
    await tx
      .update(incomeHeads)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(incomeHeads.id, id), eq(incomeHeads.schoolId, school.id)));

    const coaCode = `4010-${id.slice(0, 8).toUpperCase()}`;
    await tx
      .update(chartOfAccounts)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(chartOfAccounts.schoolId, school.id), eq(chartOfAccounts.code, coaCode)));
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const };
}

export async function createIncomeVoucherForActor(input: {
  incomeHeadId: string;
  bankAccountId?: string | null | undefined;
  amount: string | number;
  paymentMode?: string | undefined;
  paymentSource?: string | null | undefined;
  transactionReference?: string | null | undefined;
  remarks?: string | null | undefined;
  entryDate?: string | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const incomeHeadId = input.incomeHeadId.trim();
  const bankAccountId = input.bankAccountId?.trim() || null;
  const amountStr = String(input.amount).trim();
  const paymentMode = input.paymentMode?.trim() || "CASH";
  const paymentSource = input.paymentSource?.trim() || null;
  const transactionReference = input.transactionReference?.trim() || null;
  const remarks = input.remarks?.trim() || null;
  const entryDateStr = input.entryDate?.trim();

  if (!incomeHeadId || !amountStr) {
    throw new Error("Income Head and Amount are required.");
  }

  const amount = parseFloat(amountStr);
  if (isNaN(amount) || amount <= 0) {
    throw new Error("Amount must be a positive number.");
  }

  const entryDate = entryDateStr ? new Date(entryDateStr) : new Date();
  const randSuffix = crypto.randomInt(1000, 10000);
  const voucherNumber = `INC-${Date.now().toString().slice(-6)}-${randSuffix}`;

  let createdId = "";

  await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, entryDate, tx);

    const [voucher] = await tx
      .insert(incomeVouchers)
      .values({
        schoolId: school.id,
        voucherNumber,
        incomeHeadId,
        bankAccountId: bankAccountId || null,
        amount: amount.toFixed(2),
        paymentMode,
        paymentSource,
        transactionReference,
        entryDate,
        remarks,
        createdById: ctx.userId,
      })
      .returning();

    if (!voucher) throw new Error("Failed to create income voucher.");
    createdId = voucher.id;

    if (bankAccountId) {
      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} + ${amount.toFixed(2)}`,
          updatedAt: new Date(),
        })
        .where(and(eq(bankAccounts.id, bankAccountId), eq(bankAccounts.schoolId, school.id)));
    }

    const debitAccountId = bankAccountId
      ? await getBankAccountChartAccountId(school.id, bankAccountId, tx)
      : await getCashMainChartAccountId(school.id, tx);
    const creditAccountId = await getIncomeHeadChartAccountId(school.id, incomeHeadId, tx);

    await postSystemVoucher({
      schoolId: school.id,
      voucherType: "RECEIPT",
      voucherDate: entryDate,
      narration: `Non-fee revenue voucher ${voucherNumber} received from ${paymentSource || "General"} via ${paymentMode}`,
      sourceType: "ADJUSTMENT",
      sourceId: voucher.id,
      bankAccountId: bankAccountId || null,
      actorUserId: ctx.userId,
      lines: [
        {
          accountId: debitAccountId,
          debitAmount: amount.toFixed(2),
          particulars: `Income Receipt ${voucherNumber}`,
        },
        {
          accountId: creditAccountId,
          creditAmount: amount.toFixed(2),
          particulars: `Income Credit ${voucherNumber}`,
        },
      ],
      tx,
    });

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "CREATE_INCOME_VOUCHER",
      entityType: "INCOME_VOUCHER",
      entityId: voucher.id,
      newData: { voucherNumber, amount: amount.toFixed(2), paymentMode, bankAccountId },
      reason: remarks || `Income voucher ${voucherNumber} recorded`,
      performedById: ctx.userId,
    });
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return { success: true as const, id: createdId, voucherNumber };
}

export async function getBankReconciliationDataForActor(bankAccountId?: string) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const accounts = await tx.query.bankAccounts.findMany({
      where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
      orderBy: [desc(bankAccounts.createdAt)],
    });

    const activeBankId = bankAccountId || accounts[0]?.id;
    if (!activeBankId) {
      return {
        success: true as const,
        bankAccounts: accounts,
        selectedAccount: null,
        ledgerTransactions: [],
        adjustingVouchers: [],
        reconciliationCounts: { reconciled: 0, unreconciled: 0, disputed: 0 },
        userRole: ctx.role,
      };
    }

    const selectedAccount = accounts.find((a) => a.id === activeBankId) || null;

    const [ledgerTransactions, adjustingVouchers, countsRes] = await Promise.all([
      tx.query.accountLedgerTransactions.findMany({
        where: and(
          eq(accountLedgerTransactions.schoolId, school.id),
          eq(accountLedgerTransactions.bankAccountId, activeBankId),
        ),
        orderBy: [desc(accountLedgerTransactions.transactionDate)],
        limit: 150,
      }),
      tx.query.accountLedgerTransactions.findMany({
        where: and(
          eq(accountLedgerTransactions.schoolId, school.id),
          eq(accountLedgerTransactions.bankAccountId, activeBankId),
          eq(accountLedgerTransactions.sourceType, "BRS_ADJUSTMENT"),
        ),
        orderBy: [desc(accountLedgerTransactions.transactionDate)],
        limit: 50,
      }),
      tx.execute(sql`
        SELECT
          COUNT(*) FILTER (WHERE bank_reconciliation_status = 'RECONCILED')::int AS reconciled,
          COUNT(*) FILTER (WHERE bank_reconciliation_status = 'UNRECONCILED')::int AS unreconciled,
          COUNT(*) FILTER (WHERE bank_reconciliation_status = 'DISPUTED')::int AS disputed
        FROM account_ledger_transactions
        WHERE school_id = ${school.id}
          AND bank_account_id = ${activeBankId}
      `),
    ]);

    const cRow = (countsRes.rows?.[0] || {}) as Record<string, number>;
    const reconciliationCounts: BrsReconciliationCounts = {
      reconciled: Number(cRow.reconciled || 0),
      unreconciled: Number(cRow.unreconciled || 0),
      disputed: Number(cRow.disputed || 0),
    };

    return {
      success: true as const,
      bankAccounts: accounts,
      selectedAccount,
      ledgerTransactions: ledgerTransactions.map((t) => ({
        id: t.id,
        transactionNumber: t.transactionNumber,
        amount: t.amount,
        transactionType: t.transactionType,
        sourceType: t.sourceType,
        description: t.description,
        bankReconciliationStatus: t.bankReconciliationStatus,
        bankReconciledAt: t.bankReconciledAt
          ? new Date(t.bankReconciledAt).toISOString()
          : null,
        bankStatementRef: t.bankStatementRef,
        transactionDate: t.transactionDate
          ? new Date(t.transactionDate).toISOString()
          : new Date().toISOString(),
      })),
      adjustingVouchers: adjustingVouchers.map((t) => ({
        id: t.id,
        transactionNumber: t.transactionNumber,
        amount: t.amount,
        transactionType: t.transactionType,
        description: t.description,
        transactionDate: t.transactionDate
          ? new Date(t.transactionDate).toISOString()
          : new Date().toISOString(),
      })),
      reconciliationCounts,
      userRole: ctx.role,
    };
  });
}

export async function matchBankStatementForActor(params: {
  bankAccountId: string;
  statementRows: BankStatementRowInput[];
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);
  const canPersist = ctx.role !== "PRINCIPAL";

  const matchOutcome = await withTenant(school.id, async (tx) => {
    const bank = await tx.query.bankAccounts.findFirst({
      where: and(
        eq(bankAccounts.id, params.bankAccountId),
        eq(bankAccounts.schoolId, school.id),
      ),
    });
    if (!bank) throw new Error("Bank account not found.");

    const ledgerTxList = await tx.query.accountLedgerTransactions.findMany({
      where: and(
        eq(accountLedgerTransactions.schoolId, school.id),
        eq(accountLedgerTransactions.bankAccountId, params.bankAccountId),
      ),
    });

    const usedTxIds = new Set<string>();
    const results: MatchedResultItem[] = [];
    const now = new Date();
    let persistedCount = 0;

    for (const row of params.statementRows) {
      const rowDateStr = row.date.slice(0, 10);
      const rowAmount = row.withdrawal > 0 ? row.withdrawal : row.deposit;
      const isDeposit = row.deposit > 0;

      const candidates = ledgerTxList.filter((t) => {
        if (usedTxIds.has(t.id)) return false;
        if (t.bankReconciliationStatus === "RECONCILED") return false;
        const txDateStr = (t.transactionDate ? new Date(t.transactionDate) : new Date())
          .toISOString()
          .slice(0, 10);
        if (txDateStr !== rowDateStr) return false;

        const txAmount = parseFloat(t.amount);
        if (Math.abs(txAmount - rowAmount) > 0.01) return false;

        if (isDeposit && t.transactionType !== "DEBIT") return false;
        if (!isDeposit && t.transactionType !== "CREDIT") return false;

        return true;
      });

      if (candidates.length === 1 && candidates[0]) {
        const matched = candidates[0];
        usedTxIds.add(matched.id);

        let persisted = false;
        if (canPersist) {
          const statementRef = row.refNumber?.trim() || row.id;
          await tx
            .update(accountLedgerTransactions)
            .set({
              bankReconciliationStatus: "RECONCILED",
              bankReconciledAt: now,
              bankReconciledById: ctx.userId,
              bankStatementRef: statementRef,
            })
            .where(
              and(
                eq(accountLedgerTransactions.id, matched.id),
                eq(accountLedgerTransactions.schoolId, school.id),
                eq(accountLedgerTransactions.bankAccountId, params.bankAccountId),
              ),
            );

          await logFeeAuditEvent(tx, {
            schoolId: school.id,
            action: "BRS_AUTO_MATCH_RECONCILE",
            entityType: "LEDGER_TRANSACTION",
            entityId: matched.id,
            previousData: {
              bankReconciliationStatus: matched.bankReconciliationStatus,
              bankStatementRef: matched.bankStatementRef,
            },
            newData: {
              bankReconciliationStatus: "RECONCILED",
              bankReconciledAt: now.toISOString(),
              bankStatementRef: statementRef,
            },
            reason: `BRS 1-to-1 statement match (${rowDateStr}, ₹${rowAmount.toFixed(2)})`,
            performedById: ctx.userId,
          });
          persisted = true;
          persistedCount++;
        }

        results.push({
          statementRow: row,
          status: "MATCHED",
          persisted,
          matchedTx: {
            id: matched.id,
            transactionNumber: matched.transactionNumber,
            amount: matched.amount,
            transactionType: matched.transactionType,
            description: matched.description,
            transactionDate: matched.transactionDate
              ? new Date(matched.transactionDate).toISOString()
              : new Date().toISOString(),
          },
        });
      } else if (candidates.length > 1) {
        results.push({
          statementRow: row,
          status: "AMBIGUOUS",
          suggestions: candidates.map((c) => ({
            id: c.id,
            transactionNumber: c.transactionNumber,
            amount: c.amount,
            transactionType: c.transactionType,
            description: c.description,
            transactionDate: c.transactionDate
              ? new Date(c.transactionDate).toISOString()
              : new Date().toISOString(),
          })),
        });
      } else {
        results.push({ statementRow: row, status: "UNMATCHED" });
      }
    }

    const countsRes = await tx.execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE bank_reconciliation_status = 'RECONCILED')::int AS reconciled,
        COUNT(*) FILTER (WHERE bank_reconciliation_status = 'UNRECONCILED')::int AS unreconciled,
        COUNT(*) FILTER (WHERE bank_reconciliation_status = 'DISPUTED')::int AS disputed
      FROM account_ledger_transactions
      WHERE school_id = ${school.id}
        AND bank_account_id = ${params.bankAccountId}
    `);
    const cRow = (countsRes.rows?.[0] || {}) as Record<string, number>;

    const matchedCount = results.filter((r) => r.status === "MATCHED").length;
    const ambiguousCount = results.filter((r) => r.status === "AMBIGUOUS").length;
    const unmatchedCount = results.filter((r) => r.status === "UNMATCHED").length;

    const statementClosingBalance =
      params.statementRows.length > 0
        ? params.statementRows[params.statementRows.length - 1]?.balance ?? 0
        : parseFloat(bank.currentBalance);

    const ledgerBalance = parseFloat(bank.currentBalance);
    const discrepancy = Math.abs(statementClosingBalance - ledgerBalance);

    return {
      results,
      persistedCount,
      reconciliationCounts: {
        reconciled: Number(cRow.reconciled || 0),
        unreconciled: Number(cRow.unreconciled || 0),
        disputed: Number(cRow.disputed || 0),
      },
      summary: {
        totalRows: params.statementRows.length,
        matchedCount,
        ambiguousCount,
        unmatchedCount,
        statementClosingBalance,
        ledgerBalance,
        discrepancy,
      },
    };
  });

  return { success: true as const, ...matchOutcome };
}

export async function confirmManualReconciliationForActor(params: {
  bankAccountId: string;
  transactionId: string;
  status: "RECONCILED" | "DISPUTED" | "UNRECONCILED";
  statementRef?: string | undefined;
  reason?: string | undefined;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  const validStatuses = ["RECONCILED", "DISPUTED", "UNRECONCILED"];
  if (!validStatuses.includes(params.status)) {
    return { success: false, message: "Invalid reconciliation status." };
  }

  return await withTenant(school.id, async (tx) => {
    const txRow = await tx.query.accountLedgerTransactions.findFirst({
      where: and(
        eq(accountLedgerTransactions.id, params.transactionId),
        eq(accountLedgerTransactions.schoolId, school.id),
        eq(accountLedgerTransactions.bankAccountId, params.bankAccountId),
      ),
    });

    if (!txRow) {
      return {
        success: false,
        message: "Ledger transaction not found for this bank account.",
      };
    }

    const now = new Date();
    const nextRef =
      params.status === "UNRECONCILED"
        ? null
        : params.statementRef?.trim() || txRow.bankStatementRef || null;

    await tx
      .update(accountLedgerTransactions)
      .set({
        bankReconciliationStatus: params.status,
        bankReconciledAt: params.status === "UNRECONCILED" ? null : now,
        bankReconciledById: params.status === "UNRECONCILED" ? null : ctx.userId,
        bankStatementRef: nextRef,
      })
      .where(
        and(
          eq(accountLedgerTransactions.id, txRow.id),
          eq(accountLedgerTransactions.schoolId, school.id),
        ),
      );

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "BRS_MANUAL_RECONCILE",
      entityType: "LEDGER_TRANSACTION",
      entityId: txRow.id,
      previousData: {
        bankReconciliationStatus: txRow.bankReconciliationStatus,
        bankStatementRef: txRow.bankStatementRef,
      },
      newData: {
        bankReconciliationStatus: params.status,
        bankReconciledAt: params.status === "UNRECONCILED" ? null : now.toISOString(),
        bankStatementRef: nextRef,
      },
      reason: params.reason?.trim() || `Manual BRS status updated to ${params.status}`,
      performedById: ctx.userId,
    });

    return {
      success: true,
      message: `Transaction ${txRow.transactionNumber} marked as ${params.status}.`,
    };
  });
}

export async function createAdjustingJournalVoucherForActor(params: {
  bankAccountId: string;
  type: "BANK_CHARGES" | "BANK_INTEREST";
  amount: number;
  entryDate?: string | undefined;
  description: string;
  refNumber?: string | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  if (isNaN(params.amount) || params.amount <= 0) {
    throw new Error("Amount must be a positive number.");
  }

  const entryDate = params.entryDate ? new Date(params.entryDate) : new Date();
  const randSuffix = crypto.randomBytes(3).toString("hex").toUpperCase();
  const voucherNumber = `BRS-ADJ-${Date.now().toString().slice(-6)}-${randSuffix}`;
  const adjSourceId = crypto.randomUUID();

  await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, entryDate, tx);

    const bank = await tx.query.bankAccounts.findFirst({
      where: and(
        eq(bankAccounts.id, params.bankAccountId),
        eq(bankAccounts.schoolId, school.id),
      ),
    });
    if (!bank) throw new Error("Bank account not found.");

    const bankChartAccountId = await getBankAccountChartAccountId(school.id, bank.id, tx);

    let debitAccountId = "";
    let creditAccountId = "";
    let txType = "DEBIT";

    if (params.type === "BANK_CHARGES") {
      debitAccountId = await getGatewayFeesExpenseChartAccountId(school.id, tx);
      creditAccountId = bankChartAccountId;
      txType = "DEBIT";
    } else {
      debitAccountId = bankChartAccountId;
      txType = "CREDIT";

      const interestAccount = await tx.query.chartOfAccounts.findFirst({
        where: and(
          eq(chartOfAccounts.schoolId, school.id),
          eq(chartOfAccounts.code, "4010-INTEREST"),
        ),
      });
      if (!interestAccount) {
        const [created] = await tx
          .insert(chartOfAccounts)
          .values({
            schoolId: school.id,
            code: "4010-INTEREST",
            name: "Bank Interest Income",
            type: "REVENUE",
            parentCode: "4000",
            isSystem: false,
            isActive: true,
          })
          .returning();
        creditAccountId = created?.id || "";
      } else {
        creditAccountId = interestAccount.id;
      }
    }

    let finalBalance = bank.currentBalance;
    const balanceDelta =
      params.type === "BANK_CHARGES" ? -params.amount : params.amount;

    const [updatedBank] = await tx
      .update(bankAccounts)
      .set({
        currentBalance: sql`${bankAccounts.currentBalance} + ${balanceDelta.toFixed(2)}`,
        updatedAt: new Date(),
      })
      .where(and(eq(bankAccounts.id, bank.id), eq(bankAccounts.schoolId, school.id)))
      .returning();

    if (updatedBank) finalBalance = updatedBank.currentBalance;

    await postSystemVoucher({
      schoolId: school.id,
      voucherType: "JOURNAL",
      voucherDate: entryDate,
      narration: `BRS Adjusting Voucher: ${params.description} (Ref: ${params.refNumber || "N/A"})`,
      sourceType: "ADJUSTMENT",
      sourceId: adjSourceId,
      bankAccountId: bank.id,
      actorUserId: ctx.userId,
      lines: [
        {
          accountId: debitAccountId,
          debitAmount: params.amount.toFixed(2),
          particulars: `BRS Adjustment (${txType})`,
        },
        {
          accountId: creditAccountId,
          creditAmount: params.amount.toFixed(2),
          particulars: `BRS Offset (${params.refNumber || "N/A"})`,
        },
      ],
      tx,
    });

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "CREATE_BRS_ADJUSTMENT",
      entityType: "LEDGER_TRANSACTION",
      entityId: bank.id,
      newData: {
        voucherNumber,
        type: params.type,
        amount: params.amount.toFixed(2),
        bankAccountId: bank.id,
        finalBalance,
      },
      reason: params.description,
      performedById: ctx.userId,
    });
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return {
    success: true as const,
    voucherNumber,
    message: `Adjusting JV ${voucherNumber} posted successfully.`,
  };
}

export async function getJournalVouchersForActor(filters?: {
  sourceType?: string | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const txs = await withTenant(school.id, async (tx) => {
    const conditions = [
      eq(accountLedgerTransactions.schoolId, school.id),
      inArray(accountLedgerTransactions.sourceType, [
        "CONTRA",
        "JOURNAL_VOUCHER",
        "BRS_ADJUSTMENT",
        "MANUAL_ADJUSTMENT",
        "ADJUSTMENT",
      ]),
    ];

    if (filters?.sourceType && filters.sourceType !== "ALL") {
      conditions.push(eq(accountLedgerTransactions.sourceType, filters.sourceType));
    }

    return tx.query.accountLedgerTransactions.findMany({
      where: and(...conditions),
      orderBy: [
        desc(accountLedgerTransactions.transactionDate),
        desc(accountLedgerTransactions.createdAt),
      ],
      with: {
        debitAccount: true,
        creditAccount: true,
      },
      limit: 200,
    });
  });

  const items: JournalVoucherListItem[] = txs.map((tx) => ({
    id: tx.id,
    transactionNumber: tx.transactionNumber,
    sourceType: tx.sourceType,
    transactionType: tx.transactionType,
    amount: tx.amount,
    debitAccountName: tx.debitAccount?.name || "—",
    debitAccountCode: tx.debitAccount?.code || "",
    creditAccountName: tx.creditAccount?.name || "—",
    creditAccountCode: tx.creditAccount?.code || "",
    description: tx.description,
    transactionDate: tx.transactionDate
      ? new Date(tx.transactionDate).toISOString()
      : new Date().toISOString(),
  }));

  return {
    success: true as const,
    items,
    userRole: ctx.role,
  };
}

export async function getChartOfAccountsForJVForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const { accounts, banks } = await withTenant(school.id, async (tx) => {
    const [coa, bankRows] = await Promise.all([
      tx.query.chartOfAccounts.findMany({
        where: and(
          eq(chartOfAccounts.schoolId, school.id),
          eq(chartOfAccounts.isActive, true),
        ),
        orderBy: [chartOfAccounts.code],
      }),
      tx.query.bankAccounts.findMany({
        where: and(
          eq(bankAccounts.schoolId, school.id),
          eq(bankAccounts.isActive, true),
        ),
        orderBy: [bankAccounts.bankName],
      }),
    ]);
    return { accounts: coa, banks: bankRows };
  });

  return {
    success: true as const,
    accounts: accounts.map((a) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      type: a.type,
    })),
    bankAccounts: banks.map((b) => ({
      id: b.id,
      bankName: b.bankName,
      accountName: b.accountName,
      accountNumber: b.accountNumber,
      currentBalance: b.currentBalance,
    })),
    userRole: ctx.role,
  };
}

export async function createContraEntryForActor(params: {
  transferType: "CASH_TO_BANK" | "BANK_TO_CASH" | "BANK_TO_BANK";
  fromBankAccountId?: string | undefined;
  toBankAccountId?: string | undefined;
  amount: number;
  entryDate?: string | undefined;
  description: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  if (isNaN(params.amount) || params.amount <= 0) {
    throw new Error("Amount must be a positive number.");
  }

  const entryDate = params.entryDate ? new Date(params.entryDate) : new Date();
  const sourceId = crypto.randomUUID();

  const postedNumber = await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, entryDate, tx);
    const cashChartId = await getCashMainChartAccountId(school.id, tx);

    let debitChartId = "";
    let creditChartId = "";
    let primaryBankId: string | null = null;
    let narrationPrefix = "";

    if (params.transferType === "CASH_TO_BANK") {
      if (!params.toBankAccountId) throw new Error("Destination bank account is required.");
      const toBank = await tx.query.bankAccounts.findFirst({
        where: and(
          eq(bankAccounts.id, params.toBankAccountId),
          eq(bankAccounts.schoolId, school.id),
        ),
      });
      if (!toBank) throw new Error("Destination bank account not found.");

      debitChartId = await getBankAccountChartAccountId(school.id, toBank.id, tx);
      creditChartId = cashChartId;
      primaryBankId = toBank.id;
      narrationPrefix = `Contra Deposit: Cash deposited into ${toBank.bankName} (${toBank.accountNumber.slice(-4)})`;

      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} + ${params.amount.toFixed(2)}`,
          updatedAt: new Date(),
        })
        .where(and(eq(bankAccounts.id, toBank.id), eq(bankAccounts.schoolId, school.id)));
    } else if (params.transferType === "BANK_TO_CASH") {
      if (!params.fromBankAccountId) throw new Error("Source bank account is required.");
      const fromBank = await tx.query.bankAccounts.findFirst({
        where: and(
          eq(bankAccounts.id, params.fromBankAccountId),
          eq(bankAccounts.schoolId, school.id),
        ),
      });
      if (!fromBank) throw new Error("Source bank account not found.");
      if (parseFloat(fromBank.currentBalance) < params.amount) {
        throw new Error(
          `Insufficient funds in bank account (Available: ₹${fromBank.currentBalance}).`,
        );
      }

      debitChartId = cashChartId;
      creditChartId = await getBankAccountChartAccountId(school.id, fromBank.id, tx);
      primaryBankId = fromBank.id;
      narrationPrefix = `Contra Withdrawal: Cash withdrawn from ${fromBank.bankName} (${fromBank.accountNumber.slice(-4)})`;

      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} - ${params.amount.toFixed(2)}`,
          updatedAt: new Date(),
        })
        .where(and(eq(bankAccounts.id, fromBank.id), eq(bankAccounts.schoolId, school.id)));
    } else {
      if (!params.fromBankAccountId || !params.toBankAccountId) {
        throw new Error("Both source and destination bank accounts are required.");
      }
      if (params.fromBankAccountId === params.toBankAccountId) {
        throw new Error("Source and destination bank accounts must be different.");
      }

      const [fromBank, toBank] = await Promise.all([
        tx.query.bankAccounts.findFirst({
          where: and(
            eq(bankAccounts.id, params.fromBankAccountId),
            eq(bankAccounts.schoolId, school.id),
          ),
        }),
        tx.query.bankAccounts.findFirst({
          where: and(
            eq(bankAccounts.id, params.toBankAccountId),
            eq(bankAccounts.schoolId, school.id),
          ),
        }),
      ]);
      if (!fromBank || !toBank) throw new Error("Bank account not found.");
      if (parseFloat(fromBank.currentBalance) < params.amount) {
        throw new Error(
          `Insufficient funds in source account (Available: ₹${fromBank.currentBalance}).`,
        );
      }

      debitChartId = await getBankAccountChartAccountId(school.id, toBank.id, tx);
      creditChartId = await getBankAccountChartAccountId(school.id, fromBank.id, tx);
      primaryBankId = fromBank.id;
      narrationPrefix = `Contra Inter-Bank: Transfer from ${fromBank.bankName} to ${toBank.bankName}`;

      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} - ${params.amount.toFixed(2)}`,
          updatedAt: new Date(),
        })
        .where(and(eq(bankAccounts.id, fromBank.id), eq(bankAccounts.schoolId, school.id)));

      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} + ${params.amount.toFixed(2)}`,
          updatedAt: new Date(),
        })
        .where(and(eq(bankAccounts.id, toBank.id), eq(bankAccounts.schoolId, school.id)));
    }

    const voucherRes = await postSystemVoucher({
      schoolId: school.id,
      voucherType: "CONTRA",
      voucherDate: entryDate,
      narration: `${narrationPrefix}. ${params.description}`.trim(),
      sourceType: "ADJUSTMENT",
      sourceId,
      bankAccountId: primaryBankId,
      actorUserId: ctx.userId,
      lines: [
        {
          accountId: debitChartId,
          debitAmount: params.amount.toFixed(2),
          particulars: narrationPrefix,
        },
        {
          accountId: creditChartId,
          creditAmount: params.amount.toFixed(2),
          particulars: narrationPrefix,
        },
      ],
      tx,
    });

    const voucherNo = voucherRes.voucher.voucherNumber;

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "CREATE_CONTRA_ENTRY",
      entityType: "CONTRA_VOUCHER",
      entityId: voucherRes.voucher.id,
      newData: {
        voucherNumber: voucherNo,
        type: params.transferType,
        amount: params.amount.toFixed(2),
      },
      reason: params.description,
      performedById: ctx.userId,
    });

    return voucherNo;
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return {
    success: true as const,
    voucherNumber: postedNumber,
    message: `Contra entry ${postedNumber} posted successfully.`,
  };
}

export async function createGeneralJournalVoucherForActor(params: {
  entries: JVRowInput[];
  entryDate?: string | undefined;
  description: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  if (!params.entries || params.entries.length < 2) {
    throw new Error("Journal voucher requires at least two account entries.");
  }

  let totalDebits = 0;
  let totalCredits = 0;
  for (const row of params.entries) {
    if (isNaN(row.amount) || row.amount <= 0) {
      throw new Error("All entry rows must have an amount greater than zero.");
    }
    if (row.type === "DEBIT") totalDebits += row.amount;
    else if (row.type === "CREDIT") totalCredits += row.amount;
    else throw new Error("Entry row type must be DEBIT or CREDIT.");
  }

  const diff = Math.abs(totalDebits - totalCredits);
  if (diff > 0.01) {
    throw new Error(
      `Journal voucher must be balanced: Total Debits (₹${totalDebits.toFixed(2)}) does not match Total Credits (₹${totalCredits.toFixed(2)}).`,
    );
  }

  const entryDate = params.entryDate ? new Date(params.entryDate) : new Date();
  const sourceId = crypto.randomUUID();

  const postedNumber = await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, entryDate, tx);

    const voucherRes = await postSystemVoucher({
      schoolId: school.id,
      voucherType: "JOURNAL",
      voucherDate: entryDate,
      narration: params.description,
      sourceType: "ADJUSTMENT",
      sourceId,
      actorUserId: ctx.userId,
      lines: params.entries.map((row) => ({
        accountId: row.accountId,
        debitAmount: row.type === "DEBIT" ? row.amount.toFixed(2) : "0",
        creditAmount: row.type === "CREDIT" ? row.amount.toFixed(2) : "0",
        particulars: params.description,
      })),
      tx,
    });

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "CREATE_JOURNAL_VOUCHER",
      entityType: "JOURNAL_VOUCHER",
      entityId: voucherRes.voucher.id,
      newData: {
        voucherNumber: voucherRes.voucher.voucherNumber,
        totalAmount: totalDebits.toFixed(2),
        entriesCount: params.entries.length,
        description: params.description,
      },
      reason: params.description,
      performedById: ctx.userId,
    });

    return voucherRes.voucher.voucherNumber;
  });

  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);
  return {
    success: true as const,
    voucherNumber: postedNumber,
    message: `Journal voucher ${postedNumber} (₹${totalDebits.toFixed(2)}) posted successfully.`,
  };
}
