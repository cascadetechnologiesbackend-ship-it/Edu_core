import { withTenant } from "@schoolmitra/database";
import {
  accountLedgerTransactions,
  chartOfAccounts,
  vouchers,
  users,
} from "@schoolmitra/database/schema";
import { and, asc, eq, gte, lte } from "drizzle-orm";
import { toPaise, fromPaise } from "./feeAssignmentEngine";

export interface DayBookFilters {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  accountId?: string;
  voucherType?: string;
  preparedById?: string;
  minAmount?: number;
  maxAmount?: number;
}

export interface DayBookRow {
  ledgerTransactionId: string;
  transactionDate: string;
  transactionNumber: string;
  voucherId: string | null;
  voucherNumber: string | null;
  voucherType: string | null;
  voucherStatus: string | null;
  accountId: string | null;
  accountCode: string;
  accountName: string;
  side: "DEBIT" | "CREDIT";
  debitAmount: string;
  creditAmount: string;
  runningDebitTotal: string;
  runningCreditTotal: string;
  narration: string;
  preparedByName: string;
}

export async function getDayBook(schoolId: string, filters: DayBookFilters) {
  return withTenant(schoolId, async (tx) => {
    const start = new Date(`${filters.startDate}T00:00:00.000Z`);
    const end = new Date(`${filters.endDate}T23:59:59.999Z`);

    const [txRows, coaRows, voucherRows, userRows] = await Promise.all([
      tx.query.accountLedgerTransactions.findMany({
        where: and(
          eq(accountLedgerTransactions.schoolId, schoolId),
          gte(accountLedgerTransactions.transactionDate, start),
          lte(accountLedgerTransactions.transactionDate, end),
        ),
        orderBy: [
          asc(accountLedgerTransactions.transactionDate),
          asc(accountLedgerTransactions.createdAt),
        ],
      }),
      tx.query.chartOfAccounts.findMany({
        where: eq(chartOfAccounts.schoolId, schoolId),
        columns: { id: true, code: true, name: true },
      }),
      tx.query.vouchers.findMany({
        where: eq(vouchers.schoolId, schoolId),
        columns: {
          id: true,
          voucherNumber: true,
          voucherType: true,
          status: true,
          preparedById: true,
        },
      }),
      tx.query.users.findMany({
        where: eq(users.schoolId, schoolId),
        columns: { id: true, email: true },
      }),
    ]);

    const coaMap = new Map(coaRows.map((c) => [c.id, c]));
    const voucherMap = new Map(voucherRows.map((v) => [v.id, v]));
    const userMap = new Map(userRows.map((u) => [u.id, u.email || "Staff"]));

    const minPaise =
      filters.minAmount !== undefined ? toPaise(filters.minAmount) : null;
    const maxPaise =
      filters.maxAmount !== undefined ? toPaise(filters.maxAmount) : null;

    let runningDebitPaise = 0n;
    let runningCreditPaise = 0n;
    const rows: DayBookRow[] = [];

    // Helper to push a single side entry without double-subtracting CANCELLED vouchers
    // (because reversal JOURNAL lines are already posted as separate ledger entries).
    const pushEntry = (
      t: (typeof txRows)[number],
      side: "DEBIT" | "CREDIT",
      accountId: string | null,
      amtPaise: bigint,
    ) => {
      if (amtPaise <= 0n) return;
      if (filters.accountId && accountId !== filters.accountId) return;
      const v = t.voucherId ? voucherMap.get(t.voucherId) : undefined;
      if (filters.voucherType && v?.voucherType !== filters.voucherType) return;
      const prepId = v?.preparedById || t.createdById || null;
      if (filters.preparedById && prepId !== filters.preparedById) return;
      if (minPaise !== null && amtPaise < minPaise) return;
      if (maxPaise !== null && amtPaise > maxPaise) return;

      if (side === "DEBIT") runningDebitPaise += amtPaise;
      else runningCreditPaise += amtPaise;

      const acc = accountId ? coaMap.get(accountId) : undefined;
      rows.push({
        ledgerTransactionId: t.id,
        transactionDate: t.transactionDate.toISOString().slice(0, 10),
        transactionNumber: t.transactionNumber,
        voucherId: t.voucherId ?? null,
        voucherNumber: v?.voucherNumber ?? null,
        voucherType: v?.voucherType ?? t.sourceType,
        voucherStatus: v?.status ?? "POSTED",
        accountId,
        accountCode: acc?.code || "—",
        accountName: acc?.name || "Unmapped Account",
        side,
        debitAmount: side === "DEBIT" ? fromPaise(amtPaise) : "0.00",
        creditAmount: side === "CREDIT" ? fromPaise(amtPaise) : "0.00",
        runningDebitTotal: fromPaise(runningDebitPaise),
        runningCreditTotal: fromPaise(runningCreditPaise),
        narration: t.description || "",
        preparedByName: prepId ? userMap.get(prepId) || "System" : "System",
      });
    };

    for (const t of txRows) {
      const amtPaise = toPaise(t.amount || "0");
      if (t.debitAccountId) pushEntry(t, "DEBIT", t.debitAccountId, amtPaise);
      if (t.creditAccountId) pushEntry(t, "CREDIT", t.creditAccountId, amtPaise);
    }

    return {
      rows,
      totalDebits: fromPaise(runningDebitPaise),
      totalCredits: fromPaise(runningCreditPaise),
      isBalanced: runningDebitPaise === runningCreditPaise,
    };
  });
}
