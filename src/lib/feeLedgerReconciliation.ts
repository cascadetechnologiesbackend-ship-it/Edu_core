import { withTenant } from "@schoolmitra/database";
import {
  feePayments,
  accountLedgerTransactions,
  chartOfAccounts,
} from "@schoolmitra/database/schema";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { postSystemVoucher } from "./voucherPostingService";

export interface OrphanFeePayment {
  paymentId: string;
  receiptNumber: string;
  studentId: string;
  amountPaid: string;
  paymentMethod: string;
  paymentDate: string;
}

/**
 * Finds fee_payments rows in a school that have no corresponding
 * `account_ledger_transactions` entry (`sourceType = 'FEE_COLLECTION'`, `sourceId = payment.id`).
 */
export async function findOrphanFeePayments(
  schoolId: string,
): Promise<OrphanFeePayment[]> {
  return withTenant(schoolId, async (tx) => {
    const [payments, ledgerRows] = await Promise.all([
      tx.query.feePayments.findMany({
        where: and(
          eq(feePayments.schoolId, schoolId),
          eq(feePayments.isCancelled, false),
        ),
        columns: {
          id: true,
          receiptNumber: true,
          studentId: true,
          amountPaid: true,
          paymentMethod: true,
          paymentDate: true,
        },
      }),
      tx.query.accountLedgerTransactions.findMany({
        where: and(
          eq(accountLedgerTransactions.schoolId, schoolId),
          inArray(accountLedgerTransactions.sourceType, [
            "FEE_COLLECTION",
            "FEE_PAYMENT",
          ]),
        ),
        columns: { sourceId: true },
      }),
    ]);

    const postedIds = new Set(
      ledgerRows.map((l) => l.sourceId).filter((id): id is string => Boolean(id)),
    );

    return payments
      .filter((p) => !postedIds.has(p.id))
      .map((p) => ({
        paymentId: p.id,
        receiptNumber: p.receiptNumber,
        studentId: p.studentId,
        amountPaid: p.amountPaid,
        paymentMethod: p.paymentMethod,
        paymentDate: p.paymentDate.toISOString(),
      }));
  });
}

/**
 * Idempotently backfills missing `account_ledger_transactions` rows for orphan `fee_payments`.
 * Defaults strictly to `dryRun = true` to prevent accidental mutation before audit inspection.
 */
export async function backfillLedgerEntries(
  schoolId: string,
  options: { dryRun?: boolean } = {},
): Promise<{
  dryRun: boolean;
  orphanCount: number;
  backfilledCount: number;
  orphans: OrphanFeePayment[];
}> {
  const dryRun = options.dryRun ?? true;
  const orphans = await findOrphanFeePayments(schoolId);

  if (dryRun || orphans.length === 0) {
    return {
      dryRun,
      orphanCount: orphans.length,
      backfilledCount: 0,
      orphans,
    };
  }

  let backfilledCount = 0;

  await withTenant(schoolId, async (tx) => {
    const coaRows = await tx.query.chartOfAccounts.findMany({
      where: eq(chartOfAccounts.schoolId, schoolId),
      columns: { id: true, code: true },
    });
    const cashAcct = coaRows.find(
      (c) => c.code === "1000" || c.code === "1001" || c.code === "CASH",
    );
    const recvAcct = coaRows.find((c) => c.code === "1200" || c.code === "AR");

    for (const orphan of orphans) {
      if (!cashAcct || !recvAcct) continue;
      const res = await postSystemVoucher({
        schoolId,
        voucherType: "RECEIPT",
        voucherDate: new Date(orphan.paymentDate),
        narration: `Backfill Fee Receipt #${orphan.receiptNumber} (${orphan.paymentMethod})`,
        partyType: "STUDENT",
        partyId: orphan.studentId,
        sourceType: "FEE_PAYMENT",
        sourceId: orphan.paymentId,
        lines: [
          {
            accountId: cashAcct.id,
            debitAmount: orphan.amountPaid,
            particulars: `Receipt #${orphan.receiptNumber}`,
          },
          {
            accountId: recvAcct.id,
            creditAmount: orphan.amountPaid,
            particulars: `Student Receivable #${orphan.receiptNumber}`,
          },
        ],
        tx,
      });
      if (!res.alreadyExisted) {
        backfilledCount++;
      }
    }
  });

  return {
    dryRun: false,
    orphanCount: orphans.length,
    backfilledCount,
    orphans,
  };
}
