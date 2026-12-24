import { withTenant } from "@schoolmitra/database";
import { accountLedgerTransactions, chartOfAccounts, vouchers } from "@schoolmitra/database/schema";
import { and, asc, eq, gte, lte, or } from "drizzle-orm";
import { toPaise, fromPaise } from "./feeAssignmentEngine";

export interface LedgerStatementLine {
  id: string;
  date: string;
  transactionNumber: string;
  voucherId: string | null;
  voucherNumber: string | null;
  description: string;
  debitAmount: string;
  creditAmount: string;
  runningBalance: string;
}

export async function getAccountLedgerStatement(
  schoolId: string,
  accountId: string,
  startDate: string,
  endDate: string,
) {
  return withTenant(schoolId, async (tx) => {
    const account = await tx.query.chartOfAccounts.findFirst({
      where: and(
        eq(chartOfAccounts.id, accountId),
        eq(chartOfAccounts.schoolId, schoolId),
      ),
    });
    if (!account) throw new Error("Account not found.");

    const isDebitPositive =
      account.type === "ASSET" || account.type === "EXPENSE";

    const start = new Date(`${startDate}T00:00:00.000Z`);
    const end = new Date(`${endDate}T23:59:59.999Z`);

    const [allAccountTx, voucherRows] = await Promise.all([
      tx.query.accountLedgerTransactions.findMany({
        where: and(
          eq(accountLedgerTransactions.schoolId, schoolId),
          or(
            eq(accountLedgerTransactions.debitAccountId, accountId),
            eq(accountLedgerTransactions.creditAccountId, accountId),
          ),
          lte(accountLedgerTransactions.transactionDate, end),
        ),
        orderBy: [
          asc(accountLedgerTransactions.transactionDate),
          asc(accountLedgerTransactions.createdAt),
        ],
      }),
      tx.query.vouchers.findMany({
        where: eq(vouchers.schoolId, schoolId),
        columns: { id: true, voucherNumber: true },
      }),
    ]);

    const voucherMap = new Map(voucherRows.map((v) => [v.id, v.voucherNumber]));

    let openingPaise = 0n;
    let periodDebitPaise = 0n;
    let periodCreditPaise = 0n;

    const periodItems: Array<{
      id: string;
      date: string;
      transactionNumber: string;
      voucherId: string | null;
      voucherNumber: string | null;
      description: string;
      debitPaise: bigint;
      creditPaise: bigint;
    }> = [];

    for (const t of allAccountTx) {
      const amtPaise = toPaise(t.amount || "0");
      const isLegacyDualJv =
        !t.voucherLineId &&
        t.sourceType === "JOURNAL_VOUCHER" &&
        t.debitAccountId &&
        t.creditAccountId;
      if (isLegacyDualJv) {
        if (t.transactionType === "DEBIT" && t.debitAccountId !== accountId) continue;
        if (t.transactionType === "CREDIT" && t.creditAccountId !== accountId) continue;
      }
      const drPaise =
        t.debitAccountId === accountId && (!isLegacyDualJv || t.transactionType === "DEBIT")
          ? amtPaise
          : 0n;
      const crPaise =
        t.creditAccountId === accountId && (!isLegacyDualJv || t.transactionType === "CREDIT")
          ? amtPaise
          : 0n;
      const delta = isDebitPositive ? drPaise - crPaise : crPaise - drPaise;

      if (t.transactionDate < start) {
        openingPaise += delta;
      } else {
        periodDebitPaise += drPaise;
        periodCreditPaise += crPaise;
        periodItems.push({
          id: t.id,
          date: t.transactionDate.toISOString().slice(0, 10),
          transactionNumber: t.transactionNumber,
          voucherId: t.voucherId ?? null,
          voucherNumber: t.voucherId ? voucherMap.get(t.voucherId) || null : null,
          description: t.description || "",
          debitPaise: drPaise,
          creditPaise: crPaise,
        });
      }
    }

    let runningPaise = openingPaise;
    const lines: LedgerStatementLine[] = periodItems.map((item) => {
      const delta = isDebitPositive
        ? item.debitPaise - item.creditPaise
        : item.creditPaise - item.debitPaise;
      runningPaise += delta;
      return {
        id: item.id,
        date: item.date,
        transactionNumber: item.transactionNumber,
        voucherId: item.voucherId,
        voucherNumber: item.voucherNumber,
        description: item.description,
        debitAmount: fromPaise(item.debitPaise),
        creditAmount: fromPaise(item.creditPaise),
        runningBalance: fromPaise(runningPaise),
      };
    });

    return {
      account: {
        id: account.id,
        code: account.code,
        name: account.name,
        type: account.type,
        subGroup: account.subGroup ?? null,
        gstApplicability: account.gstApplicability ?? "EXEMPT",
        hsnSacCode: account.hsnSacCode ?? null,
        tdsSection: account.tdsSection ?? null,
        normalSide: isDebitPositive ? ("DEBIT" as const) : ("CREDIT" as const),
      },
      startDate,
      endDate,
      openingBalance: fromPaise(openingPaise),
      periodDebits: fromPaise(periodDebitPaise),
      periodCredits: fromPaise(periodCreditPaise),
      closingBalance: fromPaise(runningPaise),
      lines,
    };
  });
}
