"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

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

export async function getJournalVouchersAction(filters?: {
  sourceType?: string | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
}) {
  try {
    return await serverTrpcQuery<{
      success: boolean;
      items: JournalVoucherListItem[];
      userRole: string;
      message?: string;
    }>("accounting.getJournalVouchers", filters || {});
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to load journal vouchers",
      items: [] as JournalVoucherListItem[],
      userRole: "ACCOUNTANT",
    };
  }
}

export async function getChartOfAccountsForJVAction() {
  try {
    return await serverTrpcQuery<{
      success: boolean;
      accounts: Array<{ id: string; code: string; name: string; type: string }>;
      bankAccounts: Array<{
        id: string;
        bankName: string;
        accountName: string;
        accountNumber: string;
        currentBalance: string;
      }>;
      userRole: string;
      message?: string;
    }>("accounting.getChartOfAccountsForJV");
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to load accounts",
      accounts: [],
      bankAccounts: [],
      userRole: "ACCOUNTANT",
    };
  }
}

export async function createContraEntryAction(params: {
  transferType: "CASH_TO_BANK" | "BANK_TO_CASH" | "BANK_TO_BANK";
  fromBankAccountId?: string | undefined;
  toBankAccountId?: string | undefined;
  amount: number;
  entryDate?: string | undefined;
  description: string;
}) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      voucherNumber?: string;
      message: string;
    }>("accounting.createContraEntry", params);
    revalidatePath("/school/accounts/journal-vouchers");
    revalidatePath("/school/accounts/bank-accounts");
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to create Contra entry",
    };
  }
}

export async function createGeneralJournalVoucherAction(params: {
  entries: JVRowInput[];
  entryDate?: string | undefined;
  description: string;
}) {
  try {
    const res = await serverTrpcMutation<{
      success: boolean;
      voucherNumber?: string;
      message: string;
    }>("accounting.createGeneralJournalVoucher", params);
    revalidatePath("/school/accounts/journal-vouchers");
    return res;
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "Failed to create general journal voucher",
    };
  }
}
