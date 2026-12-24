import { withTenant } from "@schoolmitra/database";
import {
  accountLedgerTransactions,
  auditLogs,
  chartOfAccounts,
  fiscalPeriods,
  vouchers,
} from "@schoolmitra/database/schema";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { toPaise, fromPaise } from "./feeAssignmentEngine";
import {
  createFiscalPeriod,
  postSystemVoucher,
  type VoucherActor,
} from "./voucherPostingService";

export interface YearEndClosingPreview {
  fiscalPeriodId: string;
  financialYearStart: string;
  financialYearEnd: string;
  status: string;
  pendingApprovalCount: number;
  isReadyToClose: boolean;
  revenueAccountsCount: number;
  expenseAccountsCount: number;
  totalRevenue: string;
  totalExpense: string;
  netSurplus: string;
  closingAccounts: Array<{
    accountId: string;
    code: string;
    name: string;
    type: "REVENUE" | "EXPENSE";
    netBalancePaise: string;
    netBalanceFormatted: string;
  }>;
  carriedForwardAccountsCount: number;
}

export async function previewYearEndClosing(
  schoolId: string,
  fiscalPeriodId: string,
  txArg?: any,
): Promise<YearEndClosingPreview> {
  const run = async (tx: any): Promise<YearEndClosingPreview> => {
    const period = await tx.query.fiscalPeriods.findFirst({
      where: and(
        eq(fiscalPeriods.id, fiscalPeriodId),
        eq(fiscalPeriods.schoolId, schoolId),
      ),
    });
    if (!period) throw new Error("Fiscal period not found.");

    const startDt = new Date(`${period.financialYearStart}T00:00:00.000Z`);
    const endDt = new Date(`${period.financialYearEnd}T23:59:59.999Z`);

    const [pendingVouchers, accounts, ledgerRows] = await Promise.all([
      tx.query.vouchers.findMany({
        where: and(
          eq(vouchers.schoolId, schoolId),
          eq(vouchers.status, "PENDING_APPROVAL"),
          gte(vouchers.voucherDate, period.financialYearStart),
          lte(vouchers.voucherDate, period.financialYearEnd),
        ),
        columns: { id: true },
      }),
      tx.query.chartOfAccounts.findMany({
        where: and(
          eq(chartOfAccounts.schoolId, schoolId),
          eq(chartOfAccounts.isActive, true),
        ),
      }),
      tx.query.accountLedgerTransactions.findMany({
        where: and(
          eq(accountLedgerTransactions.schoolId, schoolId),
          gte(accountLedgerTransactions.transactionDate, startDt),
          lte(accountLedgerTransactions.transactionDate, endDt),
        ),
      }),
    ]);

    const debitMap = new Map<string, bigint>();
    const creditMap = new Map<string, bigint>();
    for (const row of ledgerRows) {
      const amt = toPaise(row.amount || "0");
      if (row.debitAccountId) {
        debitMap.set(
          row.debitAccountId,
          (debitMap.get(row.debitAccountId) || 0n) + amt,
        );
      }
      if (row.creditAccountId) {
        creditMap.set(
          row.creditAccountId,
          (creditMap.get(row.creditAccountId) || 0n) + amt,
        );
      }
    }

    let totalRevPaise = 0n;
    let totalExpPaise = 0n;
    let revCount = 0;
    let expCount = 0;
    let bsCount = 0;
    const closingAccounts: YearEndClosingPreview["closingAccounts"] = [];

    for (const acc of accounts) {
      const dr = debitMap.get(acc.id) || 0n;
      const cr = creditMap.get(acc.id) || 0n;

      if (acc.type === "REVENUE") {
        const net = cr - dr;
        if (net !== 0n) {
          revCount++;
          totalRevPaise += net;
          closingAccounts.push({
            accountId: acc.id,
            code: acc.code,
            name: acc.name,
            type: "REVENUE",
            netBalancePaise: net.toString(),
            netBalanceFormatted: fromPaise(net),
          });
        }
      } else if (acc.type === "EXPENSE") {
        const net = dr - cr;
        if (net !== 0n) {
          expCount++;
          totalExpPaise += net;
          closingAccounts.push({
            accountId: acc.id,
            code: acc.code,
            name: acc.name,
            type: "EXPENSE",
            netBalancePaise: net.toString(),
            netBalanceFormatted: fromPaise(net),
          });
        }
      } else {
        bsCount++;
      }
    }

    return {
      fiscalPeriodId: period.id,
      financialYearStart: period.financialYearStart,
      financialYearEnd: period.financialYearEnd,
      status: period.status,
      pendingApprovalCount: pendingVouchers.length,
      isReadyToClose:
        period.status === "OPEN" && pendingVouchers.length === 0,
      revenueAccountsCount: revCount,
      expenseAccountsCount: expCount,
      totalRevenue: fromPaise(totalRevPaise),
      totalExpense: fromPaise(totalExpPaise),
      netSurplus: fromPaise(totalRevPaise - totalExpPaise),
      closingAccounts,
      carriedForwardAccountsCount: bsCount,
    };
  };

  return txArg ? run(txArg) : withTenant(schoolId, run);
}

/**
 * Atomically closes a fiscal year:
 * 1. Restricts strictly to PRINCIPAL | SUPER_ADMIN.
 * 2. Acquires `SELECT ... FOR UPDATE` on `fiscal_periods`.
 * 3. Blocks if any PENDING_APPROVAL vouchers exist in the period.
 * 4. Auto-creates `RETAINED-SURPLUS` (EQUITY) if missing.
 * 5. Posts one closing JOURNAL voucher per non-zero REVENUE/EXPENSE account via `postSystemVoucher`.
 * 6. Stamps `fiscal_periods.status = 'LOCKED'`.
 * 7. Ensures next OPEN fiscal period and records an audited opening-balance snapshot
 *    (B/S accounts carry forward perpetually without duplicate opening JOURNAL ledger rows).
 */
export async function executeYearEndClosing(
  schoolId: string,
  fiscalPeriodId: string,
  nextPeriodStart: string,
  nextPeriodEnd: string,
  actor: VoucherActor,
) {
  if (actor.role !== "PRINCIPAL" && actor.role !== "SUPER_ADMIN") {
    throw new Error("Only PRINCIPAL or SUPER_ADMIN can close a financial year.");
  }

  return withTenant(schoolId, async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`,
    );

    const lockRes = await tx.execute(sql`
      SELECT "id", "status", "financial_year_start", "financial_year_end"
      FROM "fiscal_periods"
      WHERE "id" = ${fiscalPeriodId} AND "school_id" = ${schoolId}
      FOR UPDATE
    `);
    const period = (lockRes.rows || lockRes)[0];
    if (!period) throw new Error("Fiscal period not found.");
    if (period.status === "LOCKED") {
      throw new Error("This fiscal period is already LOCKED.");
    }

    const preview = await previewYearEndClosing(schoolId, fiscalPeriodId, tx);
    if (preview.pendingApprovalCount > 0) {
      throw new Error(
        `Cannot close FY: ${preview.pendingApprovalCount} voucher(s) are still PENDING_APPROVAL.`,
      );
    }

    // Ensure RETAINED-SURPLUS equity account exists
    let retainedSurplus = await tx.query.chartOfAccounts.findFirst({
      where: and(
        eq(chartOfAccounts.schoolId, schoolId),
        eq(chartOfAccounts.code, "RETAINED-SURPLUS"),
      ),
    });

    if (!retainedSurplus) {
      const [createdAcc] = await tx
        .insert(chartOfAccounts)
        .values({
          schoolId,
          code: "RETAINED-SURPLUS",
          name: "Retained Surplus / Deficit",
          type: "EQUITY",
          isActive: true,
          isSystem: true,
        })
        .returning();
      retainedSurplus = createdAcc;
    }
    if (!retainedSurplus) {
      throw new Error("Failed to resolve RETAINED-SURPLUS account.");
    }

    // Post one closing JOURNAL voucher per non-zero REVENUE/EXPENSE account
    let closingVouchersPosted = 0;
    for (const acc of preview.closingAccounts) {
      const netPaise = BigInt(acc.netBalancePaise);
      if (netPaise === 0n) continue;
      const absPaise = netPaise < 0n ? -netPaise : netPaise;

      const lines =
        acc.type === "REVENUE"
          ? netPaise > 0n
            ? [
                { accountId: acc.accountId, debitPaise: absPaise, particulars: `Close ${acc.code}` },
                { accountId: retainedSurplus.id, creditPaise: absPaise, particulars: `Retained Surplus from ${acc.code}` },
              ]
            : [
                { accountId: retainedSurplus.id, debitPaise: absPaise, particulars: `Retained Deficit from ${acc.code}` },
                { accountId: acc.accountId, creditPaise: absPaise, particulars: `Close ${acc.code}` },
              ]
          : netPaise > 0n
            ? [
                { accountId: retainedSurplus.id, debitPaise: absPaise, particulars: `Close Expense ${acc.code}` },
                { accountId: acc.accountId, creditPaise: absPaise, particulars: `Close ${acc.code}` },
              ]
            : [
                { accountId: acc.accountId, debitPaise: absPaise, particulars: `Close ${acc.code}` },
                { accountId: retainedSurplus.id, creditPaise: absPaise, particulars: `Expense Credit ${acc.code}` },
              ];

      await postSystemVoucher({
        schoolId,
        voucherType: "JOURNAL",
        voucherDate: preview.financialYearEnd,
        narration: `FY Year-End Closing: ${acc.code} (${acc.name}) -> RETAINED-SURPLUS`,
        sourceType: "ADJUSTMENT",
        sourceId: acc.accountId,
        actorUserId: actor.userId,
        lines,
        tx,
      });
      closingVouchersPosted++;
    }

    // Lock the closed FY
    const now = new Date();
    await tx
      .update(fiscalPeriods)
      .set({
        status: "LOCKED",
        lockedAt: now,
        lockedById: actor.userId,
        lockReason: `Year-end closing completed (${preview.financialYearStart} to ${preview.financialYearEnd})`,
        updatedAt: now,
      })
      .where(
        and(
          eq(fiscalPeriods.id, fiscalPeriodId),
          eq(fiscalPeriods.schoolId, schoolId),
        ),
      );

    // Ensure next OPEN FY exists (B/S balances carry perpetually without duplicate opening ledger rows)
    const existingNextRes = await tx.execute(sql`
      SELECT "id" FROM "fiscal_periods"
      WHERE "school_id" = ${schoolId}
        AND "financial_year_start" <= ${nextPeriodEnd}::date
        AND "financial_year_end" >= ${nextPeriodStart}::date
      LIMIT 1
    `);
    let nextPeriodId = (existingNextRes.rows || existingNextRes)[0]?.id as
      | string
      | undefined;

    if (!nextPeriodId) {
      const nextPeriod = await createFiscalPeriod(
        schoolId,
        nextPeriodStart,
        nextPeriodEnd,
        tx,
      );
      nextPeriodId = nextPeriod.id;
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "principal@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "fiscal_periods",
      recordId: fiscalPeriodId,
      purposeId: "year_end_closing",
      ipAddress: "0.0.0.0",
      userAgent: "YearEndClosingService",
      metadata: {
        closedPeriod: `${preview.financialYearStart}..${preview.financialYearEnd}`,
        nextPeriodId,
        nextPeriod: `${nextPeriodStart}..${nextPeriodEnd}`,
        netSurplus: preview.netSurplus,
        closingVouchersPosted,
        carriedForwardAccountsCount: preview.carriedForwardAccountsCount,
      },
    });

    return {
      closedPeriodId: fiscalPeriodId,
      nextPeriodId,
      netSurplus: preview.netSurplus,
      closingVouchersPosted,
      carriedForwardAccountsCount: preview.carriedForwardAccountsCount,
    };
  });
}
