"use server";

import crypto from "crypto";
import { withTenant } from "@/db";
import { bankAccounts, accountLedgerTransactions, chartOfAccounts } from "@/db/schema";
import { eq, and, desc, sql, inArray } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { logFeeAuditEvent } from "@/lib/auditLogger";
import { revalidatePath } from "next/cache";
import {
  assertAcademicYearNotLocked,
  getBankAccountChartAccountId,
  getCashMainChartAccountId,
} from "@schoolmitra/backend/lib/chartOfAccountsEngine";
import { postSystemVoucher } from "@schoolmitra/backend/lib/voucherPostingService";
import { invalidateFinanceTags } from "@/lib/financeCache";
import { safeRevalidateFinancePaths } from "@/lib/onlinePaymentSettlementService";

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

/**
 * Fetches existing Journal Vouchers and Contra entries from the ledger.
 * RBAC: SUPER_ADMIN, SCHOOL_ADMIN, ACCOUNTANT, PRINCIPAL
 */
export async function getJournalVouchersAction(filters?: {
  sourceType?: string | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
}) {
  try {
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
      success: true,
      items,
      userRole: ctx.role,
    };
  } catch (error: any) {
    console.error("getJournalVouchersAction error:", error);
    return {
      success: false,
      message: error.message || "Failed to load journal vouchers",
      items: [],
      userRole: "ACCOUNTANT",
    };
  }
}

/**
 * Fetches available Chart of Accounts and Bank Accounts for JV entry forms.
 * RBAC: SUPER_ADMIN, SCHOOL_ADMIN, ACCOUNTANT, PRINCIPAL
 */
export async function getChartOfAccountsForJVAction() {
  try {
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
      success: true,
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
  } catch (error: any) {
    console.error("getChartOfAccountsForJVAction error:", error);
    return {
      success: false,
      message: error.message || "Failed to load accounts",
      accounts: [],
      bankAccounts: [],
      userRole: "ACCOUNTANT",
    };
  }
}

/**
 * Creates a Contra Entry (Cash-to-Bank, Bank-to-Cash, Bank-to-Bank) cleanly via `postSystemVoucher`.
 * RBAC: SUPER_ADMIN, SCHOOL_ADMIN (ACCOUNTANT receives 403).
 */
export async function createContraEntryAction(params: {
  transferType: "CASH_TO_BANK" | "BANK_TO_CASH" | "BANK_TO_BANK";
  fromBankAccountId?: string | undefined;
  toBankAccountId?: string | undefined;
  amount: number;
  entryDate?: string | undefined;
  description: string;
}) {
  try {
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
    revalidatePath("/school/accounts/journal-vouchers");
    revalidatePath("/school/accounts/bank-accounts");
    safeRevalidateFinancePaths();

    return {
      success: true,
      voucherNumber: postedNumber,
      message: `Contra entry ${postedNumber} posted successfully.`,
    };
  } catch (error: any) {
    console.error("createContraEntryAction error:", error);
    return {
      success: false,
      message: error.message || "Failed to create Contra entry",
    };
  }
}

/**
 * Creates a multi-row General Journal Voucher via canonical `postSystemVoucher`.
 * Eliminates dual-account `account_ledger_transactions` double counting.
 * RBAC: SUPER_ADMIN, SCHOOL_ADMIN (ACCOUNTANT receives 403).
 */
export async function createGeneralJournalVoucherAction(params: {
  entries: JVRowInput[];
  entryDate?: string | undefined;
  description: string;
}) {
  try {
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
    revalidatePath("/school/accounts/journal-vouchers");
    safeRevalidateFinancePaths();

    return {
      success: true,
      voucherNumber: postedNumber,
      message: `Journal voucher ${postedNumber} (₹${totalDebits.toFixed(2)}) posted successfully.`,
    };
  } catch (error: any) {
    console.error("createGeneralJournalVoucherAction error:", error);
    return {
      success: false,
      message: error.message || "Failed to create general journal voucher",
    };
  }
}
