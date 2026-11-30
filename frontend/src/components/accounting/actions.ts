"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { bankAccounts, expenseHeads, incomeHeads } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  createManualVoucher,
  editDraftVoucher,
  approveManualVoucher,
  clearPostDatedVoucher,
  rejectManualVoucher,
  cancelPostedVoucher,
} from "@schoolmitra/backend/lib/voucherPostingService";
import {
  autoMatchBankStatementItems,
  importBankStatementLines,
  manualMatchBankStatementItem,
  parseBankStatementBuffer,
  postBrsAdjustmentVoucher,
} from "@schoolmitra/backend/lib/bankReconciliationService";
import { executeYearEndClosing } from "@schoolmitra/backend/lib/yearEndClosingService";
import {
  createCustomLedgerAccount,
  updateLedgerAccount,
  getOpeningBalanceEquityChartAccountId,
} from "@schoolmitra/backend/lib/chartOfAccountsEngine";
import { postManualOpeningBalance } from "@schoolmitra/backend/lib/openingBalanceService";
import {
  createAccountingVendor,
  updateAccountingVendor,
  createCostCentre,
  toggleCostCentreStatus,
  upsertBudgetAllocation,
  deleteBudgetAllocation,
} from "@schoolmitra/backend/lib/tallyMastersService";
import {
  recordChequeInstrument,
  depositChequeInstrument,
  clearChequeInstrument,
  bounceChequeInstrument,
  replenishPettyCashFromBank,
  recordPettyCashVoucher,
  updatePettyCashSettings,
} from "@schoolmitra/backend/lib/chequeAndPettyCashService";
import {
  updateSchoolAccountingSettings,
  postFixedAssetDepreciationVoucher,
  postPurchaseOrderOrAssetVoucher,
  postRteClaimSettlementVoucher,
  type FeeAccountingMode,
} from "@schoolmitra/backend/lib/erpAccountingPostingService";
import {
  createManualVoucherSchema,
  updateDraftVoucherSchema,
  type CreateManualVoucherInput,
  type UpdateDraftVoucherInput,
} from "@schoolmitra/validators";
import { safeRevalidateFinancePaths } from "@/lib/onlinePaymentSettlementService";

export async function createManualVoucherAction(input: CreateManualVoucherInput) {
  try {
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
    revalidatePath("/accountant/vouchers");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/school/accounting/cheques");
    revalidatePath("/accountant/cheques");
    revalidatePath("/school/accounting/vouchers/approvals");
    revalidatePath("/accountant/vouchers/approvals");
    safeRevalidateFinancePaths();
    return {
      success: true as const,
      voucherNumber: res.voucher.voucherNumber,
      status: res.voucher.status,
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to create voucher",
    };
  }
}

export async function editDraftVoucherAction(input: UpdateDraftVoucherInput) {
  try {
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
    revalidatePath("/accountant/vouchers");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/school/accounting/cheques");
    revalidatePath("/accountant/cheques");
    revalidatePath("/accountant/vouchers/approvals");
    revalidatePath("/school/accounting/vouchers/approvals");
    safeRevalidateFinancePaths();
    return {
      success: true as const,
      voucherNumber: res.voucher.voucherNumber,
      status: res.voucher.status,
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to update voucher",
    };
  }
}

export async function approveVoucherAction(voucherId: string, bankAccountId?: string | null) {
  try {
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
    revalidatePath("/accountant/vouchers");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/accountant/vouchers/approvals");
    revalidatePath("/school/accounting/vouchers/approvals");
    safeRevalidateFinancePaths();
    return { success: true as const, voucherNumber: posted?.voucherNumber };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to approve voucher",
    };
  }
}

export async function clearPostDatedVoucherAction(voucherId: string, clearingDate?: string) {
  try {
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
    revalidatePath("/accountant/vouchers");
    revalidatePath("/school/accounting/vouchers");
    safeRevalidateFinancePaths();
    return { success: true as const, voucherNumber: posted?.voucherNumber };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to clear PDC voucher",
    };
  }
}

export async function rejectVoucherAction(voucherId: string, reason: string) {
  try {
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
    revalidatePath("/accountant/vouchers/approvals");
    revalidatePath("/school/accounting/vouchers/approvals");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to reject voucher",
    };
  }
}

export async function cancelVoucherAction(voucherId: string, reason: string) {
  try {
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
    revalidatePath("/accountant/vouchers");
    revalidatePath("/school/accounting/vouchers");
    return {
      success: true as const,
      reversalVoucherNumber: res.reversalVoucher.voucherNumber,
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to cancel voucher",
    };
  }
}

export async function importBankStatementAction(formData: FormData) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    const bankAccountId = String(formData.get("bankAccountId") || "");
    const file = formData.get("file") as File | null;
    if (!bankAccountId || !file) {
      throw new Error("Select a bank account and statement file.");
    }
    const buf = Buffer.from(await file.arrayBuffer());
    const parsed = await parseBankStatementBuffer(buf, file.name);
    const res = await importBankStatementLines(school.id, bankAccountId, parsed);
    revalidatePath("/accountant/bank-reconciliation");
    revalidatePath("/school/accounting/bank-reconciliation");
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to import statement",
    };
  }
}

export async function autoMatchBrsAction(bankAccountId: string) {
  try {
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
    revalidatePath("/accountant/bank-reconciliation");
    revalidatePath("/school/accounting/bank-reconciliation");
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Auto-match failed",
    };
  }
}

export async function manualMatchBrsAction(
  itemId: string,
  ledgerTransactionId: string,
) {
  try {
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
    revalidatePath("/accountant/bank-reconciliation");
    revalidatePath("/school/accounting/bank-reconciliation");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Manual match failed",
    };
  }
}

export async function executeYearEndClosingAction(input: {
  fiscalPeriodId: string;
  nextPeriodStart: string;
  nextPeriodEnd: string;
}) {
  try {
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
    revalidatePath("/accountant/year-end-closing");
    revalidatePath("/school/accounting/year-end-closing");
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Year-end closing failed",
    };
  }
}

export async function createLedgerAccountAction(input: {
  code: string;
  name: string;
  type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
  subGroup?: string | null;
  parentCode?: string | null;
  gstApplicability?: string;
  hsnSacCode?: string | null;
  gstRate?: number;
  tdsSection?: string | null;
  isPettyCash?: boolean;
  description?: string | null;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);
    const created = await createCustomLedgerAccount(school.id, input, {
      userId: ctx.userId,
      email: ctx.email || "accountant@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/accounting/ledgers");
    revalidatePath("/accountant/ledgers");
    safeRevalidateFinancePaths();
    return { success: true as const, account: created };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to create ledger account",
    };
  }
}

export async function updateLedgerAccountAction(
  accountId: string,
  input: {
    name?: string;
    subGroup?: string | null;
    parentCode?: string | null;
    gstApplicability?: string;
    hsnSacCode?: string | null;
    gstRate?: number;
    tdsSection?: string | null;
    isPettyCash?: boolean;
    description?: string | null;
    isActive?: boolean;
  },
) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    const updated = await updateLedgerAccount(school.id, accountId, input, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/accounting/ledgers");
    revalidatePath("/accountant/ledgers");
    safeRevalidateFinancePaths();
    return { success: true as const, account: updated };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to update ledger account",
    };
  }
}

export async function postOpeningBalancesAction(input: {
  voucherDate: string;
  narration?: string;
  entries: Array<{
    accountId: string;
    side: "DEBIT" | "CREDIT";
    amount: number;
  }>;
  autoBalanceWithOpeningEquity?: boolean;
}) {
  try {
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

    revalidatePath("/school/accounting/ledgers");
    revalidatePath("/accountant/ledgers");
    safeRevalidateFinancePaths();
    return {
      success: true as const,
      voucherNumber: res.voucher.voucherNumber,
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to post opening balances",
    };
  }
}

export async function createVendorAction(input: {
  vendorCode: string;
  name: string;
  legalName?: string | null;
  category?: string;
  gstin?: string | null;
  pan?: string | null;
  tdsApplicable?: boolean;
  defaultTdsSection?: string | null;
  defaultTdsRate?: number;
  creditDays?: number;
  contactPhone?: string | null;
  contactEmail?: string | null;
  bankAccountNumber?: string | null;
  bankIfsc?: string | null;
  openingBalance?: number;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);
    const created = await createAccountingVendor(school.id, input, {
      userId: ctx.userId,
      email: ctx.email || "accountant@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/accounting/vendors");
    revalidatePath("/accountant/vendors");
    safeRevalidateFinancePaths();
    return { success: true as const, vendor: created };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to create vendor",
    };
  }
}

export async function updateVendorAction(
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
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);
    const updated = await updateAccountingVendor(school.id, vendorId, input, {
      userId: ctx.userId,
      email: ctx.email || "accountant@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/accounting/vendors");
    revalidatePath("/accountant/vendors");
    safeRevalidateFinancePaths();
    return { success: true as const, vendor: updated };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to update vendor",
    };
  }
}

export async function createCostCentreAction(input: {
  code: string;
  name: string;
  category: string;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);
    const created = await createCostCentre(school.id, input, {
      userId: ctx.userId,
      email: ctx.email || "accountant@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/accounting/cost-centres");
    revalidatePath("/accountant/cost-centres");
    return { success: true as const, costCentre: created };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to create cost centre",
    };
  }
}

export async function toggleCostCentreAction(costCentreId: string, isActive: boolean) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    await toggleCostCentreStatus(school.id, costCentreId, isActive, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/accounting/cost-centres");
    revalidatePath("/accountant/cost-centres");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to update cost centre",
    };
  }
}

export async function upsertBudgetAction(input: {
  academicYearId: string;
  accountId: string;
  budgetAmount: number;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    const res = await upsertBudgetAllocation(school.id, input, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/accounting/budgets");
    revalidatePath("/accountant/budgets");
    safeRevalidateFinancePaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save budget allocation",
    };
  }
}

export async function deleteBudgetAction(academicYearId: string, accountId: string) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    await deleteBudgetAllocation(school.id, academicYearId, accountId, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/accounting/budgets");
    revalidatePath("/accountant/budgets");
    safeRevalidateFinancePaths();
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to remove budget allocation",
    };
  }
}

export async function getQuickVoucherFormOptionsAction() {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);
    const data = await withTenant(school.id, async (tx) => {
      const [incomes, expenses, banks] = await Promise.all([
        tx.query.incomeHeads.findMany({
          where: and(eq(incomeHeads.schoolId, school.id), eq(incomeHeads.isActive, true)),
          columns: { id: true, name: true },
          orderBy: [asc(incomeHeads.name)],
        }),
        tx.query.expenseHeads.findMany({
          where: and(eq(expenseHeads.schoolId, school.id), eq(expenseHeads.isActive, true)),
          columns: { id: true, name: true },
          orderBy: [asc(expenseHeads.name)],
        }),
        tx.query.bankAccounts.findMany({
          where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
          columns: { id: true, bankName: true, accountName: true, accountNumber: true },
          orderBy: [asc(bankAccounts.bankName)],
        }),
      ]);
      return { incomes, expenses, banks };
    });
    return { success: true as const, ...data };
  } catch (err) {
    return {
      success: false as const,
      incomes: [] as Array<{ id: string; name: string }>,
      expenses: [] as Array<{ id: string; name: string }>,
      banks: [] as Array<{ id: string; bankName: string; accountName: string; accountNumber: string }>,
      error: err instanceof Error ? err.message : "Failed to load voucher heads",
    };
  }
}

export async function depositChequeAction(
  chequeId: string,
  bankAccountId: string | null,
) {
  try {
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
    revalidatePath("/school/accounting/cheques");
    revalidatePath("/accountant/cheques");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to deposit cheque",
    };
  }
}

export async function clearChequeAction(
  chequeId: string,
  clearingDate?: string,
) {
  try {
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
    revalidatePath("/school/accounting/cheques");
    revalidatePath("/accountant/cheques");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/accountant/vouchers");
    safeRevalidateFinancePaths();
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to clear cheque",
    };
  }
}

export async function bounceChequeAction(input: {
  chequeId: string;
  reason: string;
  bankCharges?: number | undefined;
  penaltyFeeAmount?: number | undefined;
  penaltyDueDate?: string | undefined;
}) {
  try {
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
    revalidatePath("/school/accounting/cheques");
    revalidatePath("/accountant/cheques");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/accountant/vouchers");
    revalidatePath("/school/transactions");
    revalidatePath("/school/due-fees");
    safeRevalidateFinancePaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to record cheque bounce",
    };
  }
}

export async function replenishPettyCashAction(input: {
  bankAccountId: string;
  amount: number;
  voucherDate?: string | undefined;
  narration?: string | undefined;
}) {
  try {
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
    revalidatePath("/school/accounting/petty-cash");
    revalidatePath("/accountant/petty-cash");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/accountant/vouchers");
    safeRevalidateFinancePaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to replenish petty cash",
    };
  }
}

export async function recordPettyCashExpenseAction(input: {
  expenseAccountId: string;
  amount: number;
  payeeName: string;
  billReference?: string | undefined;
  costCentreId?: string | undefined;
  voucherDate?: string | undefined;
  narration: string;
}) {
  try {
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
    revalidatePath("/school/accounting/petty-cash");
    revalidatePath("/accountant/petty-cash");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/accountant/vouchers");
    safeRevalidateFinancePaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to post petty cash voucher",
    };
  }
}

export async function updatePettyCashSettingsAction(input: {
  floatLimit: number;
  custodianName: string;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    const res = await updatePettyCashSettings(school.id, input, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/accounting/petty-cash");
    revalidatePath("/accountant/petty-cash");
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to update petty cash settings",
    };
  }
}

export async function postBrsAdjustmentAction(input: {
  itemId: string;
  contraAccountId: string;
  narration?: string | undefined;
  costCentreId?: string | undefined;
}) {
  try {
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
    revalidatePath("/school/accounting/bank-reconciliation");
    revalidatePath("/school/accounts/bank-reconciliation");
    revalidatePath("/accountant/bank-reconciliation");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/accountant/vouchers");
    safeRevalidateFinancePaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to post BRS adjusting entry",
    };
  }
}

export async function updateAccountingSettingsAction(input: {
  feeAccountingMode: FeeAccountingMode;
  autoPostErpVouchers: boolean;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);
    const updated = await updateSchoolAccountingSettings(school.id, input, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/accounting/ledgers");
    revalidatePath("/accountant/ledgers");
    revalidatePath("/school/accounting");
    revalidatePath("/accountant/dashboard");
    revalidatePath("/school/fee-matrix");
    safeRevalidateFinancePaths();
    return { success: true as const, settings: updated };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to update accounting mode",
    };
  }
}

export async function runFixedAssetDepreciationAction(input: {
  runKey: string;
  depreciationAmount: number;
  periodDate?: string | undefined;
  narration?: string | undefined;
}) {
  try {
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
    revalidatePath("/school/accounting/ledgers");
    revalidatePath("/accountant/ledgers");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/accountant/vouchers");
    revalidatePath("/school/accounting/day-book");
    revalidatePath("/accountant/day-book");
    safeRevalidateFinancePaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to post depreciation journal",
    };
  }
}

export async function recordAssetOrPurchaseVoucherAction(input: {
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
  try {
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
    revalidatePath("/school/accounting/ledgers");
    revalidatePath("/accountant/ledgers");
    revalidatePath("/school/accounting/vendors");
    revalidatePath("/accountant/vendors");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/accountant/vouchers");
    revalidatePath("/school/accounting/day-book");
    revalidatePath("/accountant/day-book");
    safeRevalidateFinancePaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to post purchase/asset voucher",
    };
  }
}

export async function settleRteClaimAction(input: {
  claimId: string;
  receivedAmount: number;
  bankAccountId?: string | null | undefined;
  referenceNumber?: string | null | undefined;
}) {
  try {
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
    revalidatePath("/school/concession-approvals");
    revalidatePath("/school/accounting/ledgers");
    revalidatePath("/accountant/ledgers");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/accountant/vouchers");
    safeRevalidateFinancePaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to settle RTE grant claim",
    };
  }
}
