"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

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

export async function getBankReconciliationDataAction(bankAccountId?: string) {
  try {
    return await serverTrpcQuery<any>(
      "accounting.getBankReconciliationData",
      bankAccountId ? { bankAccountId } : {},
    );
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to load reconciliation data",
      bankAccounts: [],
      selectedAccount: null,
      ledgerTransactions: [],
      adjustingVouchers: [],
      reconciliationCounts: { reconciled: 0, unreconciled: 0, disputed: 0 },
      userRole: "ACCOUNTANT",
    };
  }
}

export async function matchBankStatementAction(params: {
  bankAccountId: string;
  statementRows: BankStatementRowInput[];
}) {
  try {
    const res = await serverTrpcMutation<any>(
      "accounting.matchBankStatement",
      params,
    );
    if (res?.persistedCount > 0) {
      revalidatePath("/school/accounts/bank-reconciliation");
      revalidatePath("/accountant/dashboard");
    }
    return res;
  } catch (error: any) {
    return {
      success: false as const,
      message: error?.message || "Failed to perform reconciliation match",
    };
  }
}

export async function confirmManualReconciliationAction(params: {
  bankAccountId: string;
  transactionId: string;
  status: "RECONCILED" | "DISPUTED" | "UNRECONCILED";
  statementRef?: string | undefined;
  reason?: string | undefined;
}) {
  try {
    const res = await serverTrpcMutation<{ success: boolean; message: string }>(
      "accounting.confirmManualReconciliation",
      params,
    );
    if (res.success) {
      revalidatePath("/school/accounts/bank-reconciliation");
      revalidatePath("/accountant/dashboard");
    }
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to update reconciliation status",
    };
  }
}

export async function createAdjustingJournalVoucherAction(params: {
  bankAccountId: string;
  type: "BANK_CHARGES" | "BANK_INTEREST";
  amount: number;
  entryDate?: string | undefined;
  description: string;
  refNumber?: string | undefined;
}) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      voucherNumber: string;
      message: string;
    }>("accounting.createAdjustingJournalVoucher", params);
    revalidatePath("/school/accounts/bank-reconciliation");
    revalidatePath("/school/accounts/bank-accounts");
    revalidatePath("/school/accounting/dashboard");
    revalidatePath("/school/accounting/reports/trial-balance");
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to create adjusting journal voucher.",
    };
  }
}
