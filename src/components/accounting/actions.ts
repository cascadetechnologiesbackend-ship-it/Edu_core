"use server";

import { revalidatePath } from "next/cache";
import {
  type CreateManualVoucherInput,
  type UpdateDraftVoucherInput,
} from "@schoolmitra/validators";
import type { FeeAccountingMode } from "@/types/accounting";
import {
  serverTrpcMutation,
  serverTrpcQuery,
} from "@/lib/serverApiClient";

function revalidateAccountingPaths() {
  const paths = [
    "/accountant/vouchers",
    "/school/accounting/vouchers",
    "/school/accounting/cheques",
    "/accountant/cheques",
    "/school/accounting/vouchers/approvals",
    "/accountant/vouchers/approvals",
    "/school/accounting/ledgers",
    "/accountant/ledgers",
    "/school/accounting/vendors",
    "/accountant/vendors",
    "/school/accounting/cost-centres",
    "/accountant/cost-centres",
    "/school/accounting/budgets",
    "/accountant/budgets",
    "/school/accounting/petty-cash",
    "/accountant/petty-cash",
    "/school/accounting/bank-reconciliation",
    "/school/accounts/bank-reconciliation",
    "/accountant/bank-reconciliation",
    "/school/accounting/day-book",
    "/accountant/day-book",
    "/school/accounting",
    "/accountant/dashboard",
    "/school/fees-dashboard",
    "/school/transactions",
    "/school/due-fees",
  ];
  for (const p of paths) {
    try {
      revalidatePath(p);
    } catch {}
  }
}

export async function createManualVoucherAction(input: CreateManualVoucherInput) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      voucherNumber: string;
      status: string;
    }>("accounting.createManualVoucher", input);
    revalidateAccountingPaths();
    return res;
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to create voucher",
    };
  }
}

export async function editDraftVoucherAction(input: UpdateDraftVoucherInput) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      voucherNumber: string;
      status: string;
    }>("accounting.editDraftVoucher", input);
    revalidateAccountingPaths();
    return res;
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to update voucher",
    };
  }
}

export async function approveVoucherAction(
  voucherId: string,
  bankAccountId?: string | null,
) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      voucherNumber?: string;
    }>("accounting.approveVoucher", {
      voucherId,
      ...(bankAccountId !== undefined ? { bankAccountId } : {}),
    });
    revalidateAccountingPaths();
    return res;
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to approve voucher",
    };
  }
}

export async function clearPostDatedVoucherAction(
  voucherId: string,
  clearingDate?: string,
) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      voucherNumber?: string;
    }>("accounting.clearPostDatedVoucher", {
      voucherId,
      ...(clearingDate !== undefined ? { clearingDate } : {}),
    });
    revalidateAccountingPaths();
    return res;
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to clear PDC voucher",
    };
  }
}

export async function rejectVoucherAction(voucherId: string, reason: string) {
  try {
    const res = await serverTrpcMutation<{ success: true }>(
      "accounting.rejectVoucher",
      { voucherId, reason },
    );
    revalidateAccountingPaths();
    return res;
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to reject voucher",
    };
  }
}

export async function cancelVoucherAction(voucherId: string, reason: string) {
  try {
    const res = await serverTrpcMutation<{
      success: true;
      reversalVoucherNumber: string;
    }>("accounting.cancelVoucher", { voucherId, reason });
    revalidateAccountingPaths();
    return res;
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to cancel voucher",
    };
  }
}

export async function importBankStatementAction(formData: FormData) {
  try {
    const bankAccountId = String(formData.get("bankAccountId") || "");
    const file = formData.get("file") as File | null;
    if (!bankAccountId || !file) {
      throw new Error("Select a bank account and statement file.");
    }
    const buf = Buffer.from(await file.arrayBuffer());
    const res = await serverTrpcMutation<{
      importedCount: number;
      skippedCount: number;
    }>("accounting.importBankStatement", {
      bankAccountId,
      fileName: file.name,
      fileBase64: buf.toString("base64"),
    });
    revalidatePath("/accountant/bank-reconciliation");
    revalidatePath("/school/accounting/bank-reconciliation");
    return {
      success: true as const,
      importedCount: res.importedCount,
      skippedCount: res.skippedCount,
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to import statement",
    };
  }
}

export async function autoMatchBrsAction(bankAccountId: string) {
  try {
    const res = await serverTrpcMutation<{ matchedCount: number }>(
      "accounting.autoMatchBrs",
      { bankAccountId },
    );
    revalidatePath("/accountant/bank-reconciliation");
    revalidatePath("/school/accounting/bank-reconciliation");
    return { success: true as const, matchedCount: res.matchedCount };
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
    await serverTrpcMutation("accounting.manualMatchBrs", {
      itemId,
      ledgerTransactionId,
    });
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
    const res = await serverTrpcMutation<Record<string, any>>(
      "accounting.executeYearEndClosing",
      input,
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
    const res = await serverTrpcMutation<{ success: true; account: any }>(
      "accounting.createLedgerAccount",
      input,
    );
    revalidateAccountingPaths();
    return res;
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
    const res = await serverTrpcMutation<{ success: true; account: any }>(
      "accounting.updateLedgerAccount",
      { accountId, ...input },
    );
    revalidateAccountingPaths();
    return res;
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
    const res = await serverTrpcMutation<{ success: true; voucherNumber: string }>(
      "accounting.postOpeningBalances",
      input,
    );
    revalidateAccountingPaths();
    return res;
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
    const res = await serverTrpcMutation<{ success: true; vendor: any }>(
      "accounting.createVendor",
      input,
    );
    revalidateAccountingPaths();
    return res;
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
    const res = await serverTrpcMutation<{ success: true; vendor: any }>(
      "accounting.updateVendor",
      { vendorId, ...input },
    );
    revalidateAccountingPaths();
    return res;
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
    const res = await serverTrpcMutation<{ success: true; costCentre: any }>(
      "accounting.createCostCentre",
      input,
    );
    revalidatePath("/school/accounting/cost-centres");
    revalidatePath("/accountant/cost-centres");
    return res;
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to create cost centre",
    };
  }
}

export async function toggleCostCentreAction(
  costCentreId: string,
  isActive: boolean,
) {
  try {
    await serverTrpcMutation("accounting.toggleCostCentre", {
      costCentreId,
      isActive,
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
    const res = await serverTrpcMutation<Record<string, any>>(
      "accounting.upsertBudget",
      input,
    );
    revalidateAccountingPaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save budget allocation",
    };
  }
}

export async function deleteBudgetAction(
  academicYearId: string,
  accountId: string,
) {
  try {
    await serverTrpcMutation("accounting.deleteBudget", {
      academicYearId,
      accountId,
    });
    revalidateAccountingPaths();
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
    return await serverTrpcQuery<{
      success: true;
      incomes: Array<{ id: string; name: string }>;
      expenses: Array<{ id: string; name: string }>;
      banks: Array<{
        id: string;
        bankName: string;
        accountName: string;
        accountNumber: string;
      }>;
    }>("accounting.getQuickVoucherFormOptions");
  } catch (err) {
    return {
      success: false as const,
      incomes: [] as Array<{ id: string; name: string }>,
      expenses: [] as Array<{ id: string; name: string }>,
      banks: [] as Array<{
        id: string;
        bankName: string;
        accountName: string;
        accountNumber: string;
      }>,
      error: err instanceof Error ? err.message : "Failed to load voucher heads",
    };
  }
}

export async function depositChequeAction(
  chequeId: string,
  bankAccountId: string | null,
) {
  try {
    await serverTrpcMutation("accounting.depositCheque", {
      chequeId,
      bankAccountId,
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
    await serverTrpcMutation("accounting.clearCheque", {
      chequeId,
      ...(clearingDate !== undefined ? { clearingDate } : {}),
    });
    revalidateAccountingPaths();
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
    const res = await serverTrpcMutation<Record<string, any>>(
      "accounting.bounceCheque",
      input,
    );
    revalidateAccountingPaths();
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
    const res = await serverTrpcMutation<{
      voucherNumber: string;
      newBalance: number;
    }>("accounting.replenishPettyCash", input);
    revalidateAccountingPaths();
    return {
      success: true as const,
      voucherNumber: res.voucherNumber,
      newBalance: res.newBalance,
    };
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
    const res = await serverTrpcMutation<{
      voucherNumber: string;
      newBalance: number;
    }>("accounting.recordPettyCashExpense", input);
    revalidateAccountingPaths();
    return {
      success: true as const,
      voucherNumber: res.voucherNumber,
      newBalance: res.newBalance,
    };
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
    const res = await serverTrpcMutation<Record<string, any>>(
      "accounting.updatePettyCashSettings",
      input,
    );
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
    const res = await serverTrpcMutation<{ voucherNumber: string }>(
      "accounting.postBrsAdjustment",
      input,
    );
    revalidateAccountingPaths();
    return { success: true as const, voucherNumber: res.voucherNumber };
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
    const res = await serverTrpcMutation<{ success: true; settings: any }>(
      "accounting.updateAccountingSettings",
      input,
    );
    revalidateAccountingPaths();
    return res;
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
    const res = await serverTrpcMutation<Record<string, any>>(
      "accounting.runFixedAssetDepreciation",
      input,
    );
    revalidateAccountingPaths();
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
    const res = await serverTrpcMutation<Record<string, any>>(
      "accounting.recordAssetOrPurchaseVoucher",
      input,
    );
    revalidateAccountingPaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to post purchase/asset voucher",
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
    const res = await serverTrpcMutation<Record<string, any>>(
      "accounting.settleRteClaim",
      input,
    );
    revalidatePath("/school/concession-approvals");
    revalidateAccountingPaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to settle RTE grant claim",
    };
  }
}
