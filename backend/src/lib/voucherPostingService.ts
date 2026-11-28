import { withTenant } from "@/db";
import {
  vouchers,
  voucherLines,
  fiscalPeriods,
  chartOfAccounts,
  bankAccounts,
  accountLedgerTransactions,
  auditLogs,
} from "@/db/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { toPaise, fromPaise } from "./feeAssignmentEngine";
import { getNextSequenceValue } from "./sequenceGenerator";

export type VoucherTypeValue =
  | "RECEIPT"
  | "PAYMENT"
  | "CONTRA"
  | "JOURNAL"
  | "CREDIT_NOTE"
  | "DEBIT_NOTE"
  | "SALES"
  | "PURCHASE";

export type VoucherSourceTypeValue =
  | "MANUAL"
  | "FEE_PAYMENT"
  | "PAYROLL"
  | "REFUND"
  | "TC_SETTLEMENT"
  | "BOARD_EXAM_FEE"
  | "RTE_REIMBURSEMENT"
  | "LIBRARY_FINE"
  | "INVENTORY"
  | "LATE_FEE_ACCRUAL"
  | "ADJUSTMENT";

export type VoucherPartyTypeValue =
  | "STUDENT"
  | "VENDOR"
  | "STAFF"
  | "GOVERNMENT_RTE"
  | "OTHER";

export interface VoucherLineSpec {
  accountId: string;
  debitAmount?: number | string;
  creditAmount?: number | string;
  debitPaise?: bigint;
  creditPaise?: bigint;
  taxRate?: number | string;
  taxAmount?: number | string;
  particulars?: string | null;
}

export interface PostSystemVoucherInput {
  schoolId: string;
  academicYearId?: string | null;
  voucherType: VoucherTypeValue;
  voucherDate: string | Date;
  narration: string;
  partyType?: VoucherPartyTypeValue | null;
  partyId?: string | null;
  sourceType: Exclude<VoucherSourceTypeValue, "MANUAL">;
  sourceId: string;
  bankAccountId?: string | null;
  tdsRate?: number | string;
  actorUserId?: string | null;
  lines: VoucherLineSpec[];
  tx?: any;
}

export interface VoucherActor {
  userId: string;
  email: string;
  role: string;
}

function toIsoDate(val: string | Date): string {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return val.slice(0, 10);
}

function getIndianFyLabel(isoDate: string): string {
  const [yStr, mStr] = isoDate.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  const startYear = month >= 4 ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, "0");
  return `${startYear}-${endShort}`;
}

function normalizeLinePaise(line: VoucherLineSpec): {
  debitPaise: bigint;
  creditPaise: bigint;
} {
  const debitPaise =
    line.debitPaise !== undefined
      ? line.debitPaise
      : toPaise(line.debitAmount ?? 0);
  const creditPaise =
    line.creditPaise !== undefined
      ? line.creditPaise
      : toPaise(line.creditAmount ?? 0);

  const validDebit = debitPaise > 0n && creditPaise === 0n;
  const validCredit = creditPaise > 0n && debitPaise === 0n;
  if (!validDebit && !validCredit) {
    throw new Error(
      "Each voucher line must have exactly one positive side (debit or credit).",
    );
  }
  return { debitPaise, creditPaise };
}

/**
 * Acquires a parallel-safe `FOR SHARE` row lock on the fiscal period covering `voucherDate`
 * and rejects posting if no OPEN fiscal period covers that date.
 */
export async function assertFiscalPeriodOpenForPosting(
  schoolId: string,
  voucherDateIso: string,
  tx: any,
) {
  const res = await tx.execute(sql`
    SELECT "id", "status", "financial_year_start", "financial_year_end"
    FROM "fiscal_periods"
    WHERE "school_id" = ${schoolId}
      AND "financial_year_start" <= ${voucherDateIso}::date
      AND "financial_year_end" >= ${voucherDateIso}::date
    LIMIT 1
    FOR SHARE
  `);
  const row = (res.rows || res)[0];
  if (!row) {
    throw new Error(
      `No fiscal period covers voucher date ${voucherDateIso}. Create an OPEN fiscal period first.`,
    );
  }
  if (row.status !== "OPEN") {
    throw new Error(
      `Fiscal period (${row.financial_year_start} to ${row.financial_year_end}) is LOCKED. Posting rejected.`,
    );
  }
  return row;
}

/**
 * Creates a new OPEN fiscal period after verifying it does not overlap any existing period for the school.
 */
export async function createFiscalPeriod(
  schoolId: string,
  financialYearStart: string,
  financialYearEnd: string,
  tx?: any,
) {
  if (financialYearEnd < financialYearStart) {
    throw new Error("financialYearEnd must be on or after financialYearStart.");
  }

  const run = async (executor: any) => {
    await executor.execute(
      sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`,
    );

    const overlapRes = await executor.execute(sql`
      SELECT "id", "financial_year_start", "financial_year_end"
      FROM "fiscal_periods"
      WHERE "school_id" = ${schoolId}
        AND "financial_year_start" <= ${financialYearEnd}::date
        AND "financial_year_end" >= ${financialYearStart}::date
      LIMIT 1
    `);
    const existing = (overlapRes.rows || overlapRes)[0];
    if (existing) {
      throw new Error(
        `Fiscal period overlaps existing period (${existing.financial_year_start} to ${existing.financial_year_end}).`,
      );
    }

    const [created] = await executor
      .insert(fiscalPeriods)
      .values({
        schoolId,
        financialYearStart,
        financialYearEnd,
        status: "OPEN",
      })
      .returning();
    return created;
  };

  return tx ? run(tx) : withTenant(schoolId, run);
}

/**
 * Locks a fiscal period exclusively (`FOR UPDATE`) so concurrent postings cannot race with closing.
 */
export async function lockFiscalPeriod(
  schoolId: string,
  periodId: string,
  actor: VoucherActor,
  reason: string,
  tx?: any,
) {
  if (actor.role !== "PRINCIPAL" && actor.role !== "SUPER_ADMIN") {
    throw new Error("Only PRINCIPAL or SUPER_ADMIN can lock a fiscal period.");
  }

  const run = async (executor: any) => {
    await executor.execute(
      sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`,
    );
    const lockRes = await executor.execute(sql`
      SELECT "id", "status"
      FROM "fiscal_periods"
      WHERE "id" = ${periodId} AND "school_id" = ${schoolId}
      FOR UPDATE
    `);
    const period = (lockRes.rows || lockRes)[0];
    if (!period) throw new Error("Fiscal period not found.");
    if (period.status === "LOCKED") return period;

    const [updated] = await executor
      .update(fiscalPeriods)
      .set({
        status: "LOCKED",
        lockedAt: new Date(),
        lockedById: actor.userId,
        lockReason: reason,
        updatedAt: new Date(),
      })
      .where(
        and(eq(fiscalPeriods.id, periodId), eq(fiscalPeriods.schoolId, schoolId)),
      )
      .returning();

    await executor.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "principal@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "fiscal_periods",
      recordId: periodId,
      purposeId: "fiscal_period_lock",
      ipAddress: "0.0.0.0",
      userAgent: "VoucherPostingService",
      metadata: { reason, status: "LOCKED" },
    });

    return updated;
  };

  return tx ? run(tx) : withTenant(schoolId, run);
}

async function validateLinesAndAccounts(
  schoolId: string,
  voucherType: VoucherTypeValue,
  expectedAmountPaise: bigint | null,
  lines: VoucherLineSpec[],
  bankAccountId: string | null | undefined,
  tx: any,
) {
  if (lines.length < 2) {
    throw new Error("A double-entry voucher requires at least 2 lines.");
  }

  let totalDebitPaise = 0n;
  let totalCreditPaise = 0n;
  const normalized = lines.map((l) => {
    const { debitPaise, creditPaise } = normalizeLinePaise(l);
    totalDebitPaise += debitPaise;
    totalCreditPaise += creditPaise;
    return { ...l, debitPaise, creditPaise };
  });

  if (totalDebitPaise <= 0n || totalDebitPaise !== totalCreditPaise) {
    throw new Error(
      `Unbalanced voucher: total debit (${fromPaise(totalDebitPaise)}) != total credit (${fromPaise(totalCreditPaise)}).`,
    );
  }
  if (expectedAmountPaise !== null && expectedAmountPaise !== totalDebitPaise) {
    throw new Error(
      `Voucher amount (${fromPaise(expectedAmountPaise)}) must equal line total (${fromPaise(totalDebitPaise)}).`,
    );
  }

  const accountIds = Array.from(new Set(lines.map((l) => l.accountId)));
  const accRows = await tx.query.chartOfAccounts.findMany({
    where: and(
      eq(chartOfAccounts.schoolId, schoolId),
      inArray(chartOfAccounts.id, accountIds),
      eq(chartOfAccounts.isActive, true),
    ),
  });
  const accMap = new Map<string, { id: string; type: string; code: string }>(
    accRows.map((a: any) => [a.id, a]),
  );

  for (const id of accountIds) {
    if (!accMap.has(id)) {
      throw new Error(`Account ${id} is inactive or does not belong to this school.`);
    }
  }

  if (bankAccountId) {
    const bankAcc = await tx.query.bankAccounts.findFirst({
      where: and(
        eq(bankAccounts.id, bankAccountId),
        eq(bankAccounts.schoolId, schoolId),
        eq(bankAccounts.isActive, true),
      ),
      columns: { id: true },
    });
    if (!bankAcc) {
      throw new Error("Referenced bank account is inactive or does not belong to this school.");
    }
  }

  if (voucherType === "RECEIPT" || voucherType === "PAYMENT" || voucherType === "CONTRA") {
    const assetLineCount = normalized.filter(
      (l) => accMap.get(l.accountId)?.type === "ASSET",
    ).length;
    if (voucherType === "CONTRA" && assetLineCount < 2) {
      throw new Error("CONTRA vouchers must transfer between two ASSET (cash/bank) accounts.");
    }
    if ((voucherType === "RECEIPT" || voucherType === "PAYMENT") && assetLineCount < 1) {
      throw new Error(`${voucherType} vouchers must include at least one ASSET (cash/bank) line.`);
    }
  }

  return { totalPaise: totalDebitPaise, normalized };
}

async function postLinesToLedger(
  tx: any,
  params: {
    schoolId: string;
    voucher: {
      id: string;
      voucherNumber: string;
      voucherDate: string;
      narration: string;
      sourceType: string;
      sourceId: string | null;
    };
    insertedLines: Array<{
      id: string;
      accountId: string;
      debitAmount: string;
      creditAmount: string;
      particulars: string | null;
    }>;
    bankAccountId?: string | null | undefined;
    actorUserId?: string | null | undefined;
  },
): Promise<string | null> {
  let firstLedgerId: string | null = null;
  const txDate = new Date(`${params.voucher.voucherDate}T00:00:00.000Z`);

  for (let i = 0; i < params.insertedLines.length; i++) {
    const line = params.insertedLines[i]!;
    const debitPaise = toPaise(line.debitAmount);
    const creditPaise = toPaise(line.creditAmount);
    const isDebit = debitPaise > 0n;
    const amtStr = isDebit ? line.debitAmount : line.creditAmount;

    const [ledgerRow] = await tx
      .insert(accountLedgerTransactions)
      .values({
        schoolId: params.schoolId,
        voucherId: params.voucher.id,
        voucherLineId: line.id,
        transactionNumber: `${params.voucher.voucherNumber}-L${i + 1}`,
        sourceType: params.voucher.sourceType,
        sourceId: params.voucher.sourceId,
        bankAccountId: params.bankAccountId ?? null,
        transactionType: isDebit ? "DEBIT" : "CREDIT",
        amount: amtStr,
        debitAccountId: isDebit ? line.accountId : null,
        creditAccountId: isDebit ? null : line.accountId,
        description: line.particulars || params.voucher.narration,
        transactionDate: txDate,
        createdById: params.actorUserId ?? null,
      })
      .returning({ id: accountLedgerTransactions.id });

    if (!firstLedgerId && ledgerRow?.id) {
      firstLedgerId = ledgerRow.id;
    }
  }

  return firstLedgerId;
}

/**
 * Single authoritative system posting function. Idempotent on (schoolId, sourceType, sourceId, voucherType).
 */
export async function postSystemVoucher(input: PostSystemVoucherInput) {
  const executeFn = async (tx: any) => {
    await tx.execute(
      sql`SELECT set_config('app.current_school_id', ${input.schoolId}, true)`,
    );

    const existing = await tx.query.vouchers.findFirst({
      where: and(
        eq(vouchers.schoolId, input.schoolId),
        eq(vouchers.sourceType, input.sourceType),
        eq(vouchers.sourceId, input.sourceId),
        eq(vouchers.voucherType, input.voucherType),
      ),
      with: { lines: true },
    });
    if (existing) {
      return { voucher: existing, alreadyExisted: true };
    }

    const voucherDateIso = toIsoDate(input.voucherDate);
    await assertFiscalPeriodOpenForPosting(input.schoolId, voucherDateIso, tx);

    const { totalPaise, normalized } = await validateLinesAndAccounts(
      input.schoolId,
      input.voucherType,
      null,
      input.lines,
      input.bankAccountId,
      tx,
    );

    const fy = getIndianFyLabel(voucherDateIso);
    const seq = await getNextSequenceValue(
      input.schoolId,
      `voucher:${input.voucherType}:${fy}`,
      tx,
    );
    const voucherNumber = `${input.voucherType.slice(0, 3)}-${fy}-${String(seq).padStart(4, "0")}`;

    const [created] = await tx
      .insert(vouchers)
      .values({
        schoolId: input.schoolId,
        academicYearId: input.academicYearId ?? null,
        voucherType: input.voucherType,
        voucherNumber,
        voucherDate: voucherDateIso,
        narration: input.narration,
        partyType: input.partyType ?? null,
        partyId: input.partyId ?? null,
        amount: fromPaise(totalPaise),
        tdsRate: String(input.tdsRate ?? "0"),
        status: "POSTED",
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        preparedById: input.actorUserId ?? null,
        approvedById: input.actorUserId ?? null,
        approvedAt: new Date(),
      })
      .onConflictDoNothing()
      .returning();

    if (!created) {
      const raced = await tx.query.vouchers.findFirst({
        where: and(
          eq(vouchers.schoolId, input.schoolId),
          eq(vouchers.sourceType, input.sourceType),
          eq(vouchers.sourceId, input.sourceId),
          eq(vouchers.voucherType, input.voucherType),
        ),
        with: { lines: true },
      });
      if (raced) return { voucher: raced, alreadyExisted: true };
      throw new Error("Failed to insert system voucher.");
    }

    const insertedLines = await tx
      .insert(voucherLines)
      .values(
        normalized.map((l) => ({
          schoolId: input.schoolId,
          voucherId: created.id,
          accountId: l.accountId,
          debitAmount: fromPaise(l.debitPaise),
          creditAmount: fromPaise(l.creditPaise),
          taxRate: String(l.taxRate ?? "0"),
          taxAmount: String(l.taxAmount ?? "0"),
          particulars: l.particulars ?? null,
        })),
      )
      .returning();

    const firstLedgerId = await postLinesToLedger(tx, {
      schoolId: input.schoolId,
      voucher: created,
      insertedLines,
      bankAccountId: input.bankAccountId,
      actorUserId: input.actorUserId,
    });

    const [posted] = await tx
      .update(vouchers)
      .set({ ledgerTransactionId: firstLedgerId, updatedAt: new Date() })
      .where(and(eq(vouchers.id, created.id), eq(vouchers.schoolId, input.schoolId)))
      .returning();

    return {
      voucher: { ...(posted || created), lines: insertedLines },
      alreadyExisted: false,
    };
  };

  return input.tx ? executeFn(input.tx) : withTenant(input.schoolId, executeFn);
}

/**
 * Creates a manual voucher (DRAFT or PENDING_APPROVAL). ACCOUNTANT vouchers always enter PENDING_APPROVAL.
 */
export async function createManualVoucher(
  schoolId: string,
  input: {
    academicYearId?: string | null;
    voucherType: VoucherTypeValue;
    voucherDate: string;
    narration: string;
    partyType?: VoucherPartyTypeValue | null;
    partyId?: string | null;
    amount: number | string;
    tdsRate?: number | string;
    bankAccountId?: string | null;
    submitForApproval?: boolean;
    attachments?: string[];
    lines: VoucherLineSpec[];
  },
  actor: VoucherActor,
) {
  return withTenant(schoolId, async (tx) => {
    const voucherDateIso = toIsoDate(input.voucherDate);
    await assertFiscalPeriodOpenForPosting(schoolId, voucherDateIso, tx);

    const expectedPaise = toPaise(input.amount);
    const { totalPaise, normalized } = await validateLinesAndAccounts(
      schoolId,
      input.voucherType,
      expectedPaise,
      input.lines,
      input.bankAccountId,
      tx,
    );

    const fy = getIndianFyLabel(voucherDateIso);
    const seq = await getNextSequenceValue(
      schoolId,
      `voucher:${input.voucherType}:${fy}`,
      tx,
    );
    const voucherNumber = `${input.voucherType.slice(0, 3)}-${fy}-${String(seq).padStart(4, "0")}`;

    const status =
      actor.role === "ACCOUNTANT" || input.submitForApproval !== false
        ? ("PENDING_APPROVAL" as const)
        : ("DRAFT" as const);

    const [created] = await tx
      .insert(vouchers)
      .values({
        schoolId,
        academicYearId: input.academicYearId ?? null,
        voucherType: input.voucherType,
        voucherNumber,
        voucherDate: voucherDateIso,
        narration: input.narration,
        partyType: input.partyType ?? null,
        partyId: input.partyId ?? null,
        amount: fromPaise(totalPaise),
        tdsRate: String(input.tdsRate ?? "0"),
        status,
        sourceType: "MANUAL",
        attachments: input.attachments ?? [],
        preparedById: actor.userId,
      })
      .returning();

    if (!created) throw new Error("Failed to create voucher.");

    const insertedLines = await tx
      .insert(voucherLines)
      .values(
        normalized.map((l) => ({
          schoolId,
          voucherId: created.id,
          accountId: l.accountId,
          debitAmount: fromPaise(l.debitPaise),
          creditAmount: fromPaise(l.creditPaise),
          taxRate: String(l.taxRate ?? "0"),
          taxAmount: String(l.taxAmount ?? "0"),
          particulars: l.particulars ?? null,
        })),
      )
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "accountant@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "vouchers",
      recordId: created.id,
      purposeId: "manual_voucher_create",
      ipAddress: "0.0.0.0",
      userAgent: "VoucherPostingService",
      metadata: { voucherNumber, voucherType: input.voucherType, status },
    });

    return { voucher: created, lines: insertedLines };
  });
}

/**
 * Maker-checker approval: only SCHOOL_ADMIN, PRINCIPAL, or SUPER_ADMIN; approver !== preparer.
 */
export async function approveManualVoucher(
  schoolId: string,
  voucherId: string,
  actor: VoucherActor,
  bankAccountId?: string | null,
) {
  if (
    actor.role !== "SCHOOL_ADMIN" &&
    actor.role !== "PRINCIPAL" &&
    actor.role !== "SUPER_ADMIN"
  ) {
    throw new Error("Only SCHOOL_ADMIN, PRINCIPAL, or SUPER_ADMIN can approve vouchers.");
  }

  return withTenant(schoolId, async (tx) => {
    const voucher = await tx.query.vouchers.findFirst({
      where: and(eq(vouchers.id, voucherId), eq(vouchers.schoolId, schoolId)),
      with: { lines: true },
    });
    if (!voucher) throw new Error("Voucher not found.");
    if (voucher.status !== "PENDING_APPROVAL") {
      throw new Error(`Cannot approve voucher in status ${voucher.status}.`);
    }
    if (voucher.preparedById && voucher.preparedById === actor.userId) {
      throw new Error(
        "Maker-checker violation: approver must be different from the preparer.",
      );
    }

    await assertFiscalPeriodOpenForPosting(schoolId, voucher.voucherDate, tx);

    const firstLedgerId = await postLinesToLedger(tx, {
      schoolId,
      voucher,
      insertedLines: voucher.lines,
      bankAccountId,
      actorUserId: actor.userId,
    });

    const [posted] = await tx
      .update(vouchers)
      .set({
        status: "POSTED",
        approvedById: actor.userId,
        approvedAt: new Date(),
        ledgerTransactionId: firstLedgerId,
        updatedAt: new Date(),
      })
      .where(and(eq(vouchers.id, voucherId), eq(vouchers.schoolId, schoolId)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "vouchers",
      recordId: voucherId,
      purposeId: "manual_voucher_approve",
      ipAddress: "0.0.0.0",
      userAgent: "VoucherPostingService",
      metadata: {
        voucherNumber: voucher.voucherNumber,
        previousStatus: voucher.status,
        newStatus: "POSTED",
        ledgerTransactionId: firstLedgerId,
      },
    });

    return posted;
  });
}

/**
 * Rejects a PENDING_APPROVAL voucher back to DRAFT with a mandatory reason.
 */
export async function rejectManualVoucher(
  schoolId: string,
  voucherId: string,
  reason: string,
  actor: VoucherActor,
) {
  if (
    actor.role !== "SCHOOL_ADMIN" &&
    actor.role !== "PRINCIPAL" &&
    actor.role !== "SUPER_ADMIN"
  ) {
    throw new Error("Only SCHOOL_ADMIN, PRINCIPAL, or SUPER_ADMIN can reject vouchers.");
  }
  if (!reason || reason.trim().length < 3) {
    throw new Error("Rejection reason is required.");
  }

  return withTenant(schoolId, async (tx) => {
    const voucher = await tx.query.vouchers.findFirst({
      where: and(eq(vouchers.id, voucherId), eq(vouchers.schoolId, schoolId)),
    });
    if (!voucher) throw new Error("Voucher not found.");
    if (voucher.status !== "PENDING_APPROVAL") {
      throw new Error(`Cannot reject voucher in status ${voucher.status}.`);
    }

    const [updated] = await tx
      .update(vouchers)
      .set({
        status: "DRAFT",
        rejectionReason: reason.trim(),
        updatedAt: new Date(),
      })
      .where(and(eq(vouchers.id, voucherId), eq(vouchers.schoolId, schoolId)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "vouchers",
      recordId: voucherId,
      purposeId: "manual_voucher_reject",
      ipAddress: "0.0.0.0",
      userAgent: "VoucherPostingService",
      metadata: {
        voucherNumber: voucher.voucherNumber,
        previousStatus: voucher.status,
        newStatus: "DRAFT",
        reason: reason.trim(),
      },
    });

    return updated;
  });
}

/**
 * Cancels a POSTED voucher by creating a mirrored JOURNAL reversal voucher (never deletes).
 * Enforces OPEN fiscal period and partial unique index on (schoolId, reversedVoucherId).
 */
export async function cancelPostedVoucher(
  schoolId: string,
  voucherId: string,
  reason: string,
  actor: VoucherActor,
  reversalDate?: string | Date,
) {
  if (!reason || reason.trim().length < 3) {
    throw new Error("Cancellation reason is required.");
  }

  return withTenant(schoolId, async (tx) => {
    const original = await tx.query.vouchers.findFirst({
      where: and(eq(vouchers.id, voucherId), eq(vouchers.schoolId, schoolId)),
      with: { lines: true },
    });
    if (!original) throw new Error("Voucher not found.");
    if (original.status !== "POSTED") {
      throw new Error("Only POSTED vouchers can be cancelled.");
    }

    const existingReversal = await tx.query.vouchers.findFirst({
      where: and(
        eq(vouchers.schoolId, schoolId),
        eq(vouchers.reversedVoucherId, original.id),
      ),
      columns: { id: true },
    });
    if (existingReversal) {
      throw new Error("This voucher has already been reversed.");
    }

    const revDateIso = reversalDate ? toIsoDate(reversalDate) : original.voucherDate;
    await assertFiscalPeriodOpenForPosting(schoolId, revDateIso, tx);

    const fy = getIndianFyLabel(revDateIso);
    const seq = await getNextSequenceValue(schoolId, `voucher:JOURNAL:${fy}`, tx);
    const revNumber = `JOU-${fy}-${String(seq).padStart(4, "0")}`;

    const [reversal] = await tx
      .insert(vouchers)
      .values({
        schoolId,
        academicYearId: original.academicYearId,
        voucherType: "JOURNAL",
        voucherNumber: revNumber,
        voucherDate: revDateIso,
        narration: `Reversal of ${original.voucherNumber}: ${reason.trim()}`,
        partyType: original.partyType,
        partyId: original.partyId,
        amount: original.amount,
        tdsRate: original.tdsRate,
        status: "POSTED",
        sourceType: "ADJUSTMENT",
        sourceId: original.id,
        reversedVoucherId: original.id,
        preparedById: actor.userId,
        approvedById: actor.userId,
        approvedAt: new Date(),
      })
      .returning();

    if (!reversal) throw new Error("Failed to create reversal voucher.");

    const revLines = await tx
      .insert(voucherLines)
      .values(
        original.lines.map((l) => ({
          schoolId,
          voucherId: reversal.id,
          accountId: l.accountId,
          debitAmount: l.creditAmount,
          creditAmount: l.debitAmount,
          taxRate: l.taxRate,
          taxAmount: l.taxAmount,
          particulars: `Reversal: ${l.particulars || original.narration}`,
        })),
      )
      .returning();

    const firstLedgerId = await postLinesToLedger(tx, {
      schoolId,
      voucher: reversal,
      insertedLines: revLines,
      actorUserId: actor.userId,
    });

    await tx
      .update(vouchers)
      .set({ ledgerTransactionId: firstLedgerId, updatedAt: new Date() })
      .where(and(eq(vouchers.id, reversal.id), eq(vouchers.schoolId, schoolId)));

    await tx
      .update(vouchers)
      .set({ status: "CANCELLED", updatedAt: new Date() })
      .where(and(eq(vouchers.id, original.id), eq(vouchers.schoolId, schoolId)));

    await tx.insert(auditLogs).values([
      {
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "admin@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "vouchers",
        recordId: original.id,
        purposeId: "voucher_cancel",
        ipAddress: "0.0.0.0",
        userAgent: "VoucherPostingService",
        metadata: {
          voucherNumber: original.voucherNumber,
          newStatus: "CANCELLED",
          reversalVoucherId: reversal.id,
          reason: reason.trim(),
        },
      },
      {
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "admin@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "vouchers",
        recordId: reversal.id,
        purposeId: "voucher_reversal_create",
        ipAddress: "0.0.0.0",
        userAgent: "VoucherPostingService",
        metadata: {
          voucherNumber: revNumber,
          reversedVoucherId: original.id,
        },
      },
    ]);

    return { cancelledVoucherId: original.id, reversalVoucher: reversal };
  });
}
