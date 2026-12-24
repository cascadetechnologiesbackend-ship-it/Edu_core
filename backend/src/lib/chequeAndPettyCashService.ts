import { withTenant, db } from "@schoolmitra/database";
import {
  academicYears,
  accountLedgerTransactions,
  auditLogs,
  bankAccounts,
  chartOfAccounts,
  chequeInstruments,
  costCentres,
  feeInstallmentItems,
  feeInstallmentPlans,
  feeInvoices,
  feePayments,
  pettyCashImprests,
  vouchers,
} from "@schoolmitra/database/schema";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { fromPaise, toPaise } from "./feeAssignmentEngine";
import {
  assertAcademicYearNotLocked,
  getBankAccountChartAccountId,
  getBankChargesChartAccountId,
  getCashMainChartAccountId,
  getPettyCashChartAccountId,
  getStudentReceivableChartAccountId,
} from "./chartOfAccountsEngine";
import { postSystemVoucher, clearPostDatedVoucher } from "./voucherPostingService";
import { syncCarryForwardStatusForStudents } from "./feeCarryForwardService";

export interface ChequeInstrumentView {
  id: string;
  direction: string;
  chequeNumber: string;
  chequeDate: string;
  isPostDated: boolean;
  bankName: string | null;
  drawnOnBank: string | null;
  amount: string;
  partyType: string | null;
  partyId: string | null;
  partyName: string | null;
  studentFeeInvoiceIds: string[];
  bankAccountId: string | null;
  bankAccountLabel: string | null;
  voucherId: string | null;
  paymentId: string | null;
  status: string;
  bounceReason: string | null;
  bankCharges: string;
  bouncePenaltyInvoiceId: string | null;
  depositedAt: string | null;
  clearedAt: string | null;
  bouncedAt: string | null;
}

export interface RecordChequeInput {
  direction: "INWARD_FEE" | "OUTWARD_EXPENSE";
  chequeNumber: string;
  chequeDate: string;
  isPostDated?: boolean | undefined;
  bankName?: string | null | undefined;
  drawnOnBank?: string | null | undefined;
  amount: number | string;
  partyType?: string | null | undefined;
  partyId?: string | null | undefined;
  partyName?: string | null | undefined;
  studentFeeInvoiceIds?: string[] | undefined;
  bankAccountId?: string | null | undefined;
  voucherId?: string | null | undefined;
  paymentId?: string | null | undefined;
  createdById?: string | null | undefined;
}

/**
 * Records an inward or outward cheque / PDC instrument into `cheque_instruments`.
 * Can compose inside an active `tx` (such as counter collection) or open `withTenant`.
 */
export async function recordChequeInstrument(
  schoolId: string,
  input: RecordChequeInput,
  txOrExecutor?: any,
) {
  const amtPaise = toPaise(input.amount);
  if (amtPaise <= 0n) {
    throw new Error("Cheque amount must be greater than zero.");
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const chequeDateIso = (input.chequeDate || todayIso).slice(0, 10);
  const chequeNumber =
    (input.chequeNumber || "").trim() || `CHQ-${Date.now().toString().slice(-6)}`;
  const isPostDated = Boolean(input.isPostDated || chequeDateIso > todayIso);
  const status = isPostDated ? "POST_DATED" : "DEPOSITED";

  const run = async (tx: any) => {
    const [created] = await tx
      .insert(chequeInstruments)
      .values({
        schoolId,
        direction: input.direction,
        chequeNumber,
        chequeDate: chequeDateIso,
        isPostDated,
        bankName: input.bankName?.trim() || null,
        drawnOnBank: input.drawnOnBank?.trim() || null,
        amount: fromPaise(amtPaise),
        partyType: input.partyType || null,
        partyId: input.partyId || null,
        partyName: input.partyName?.trim() || null,
        studentFeeInvoiceIds: input.studentFeeInvoiceIds || [],
        bankAccountId: input.bankAccountId || null,
        voucherId: input.voucherId || null,
        paymentId: input.paymentId || null,
        status,
        depositedAt: status === "DEPOSITED" ? new Date() : null,
        createdById: input.createdById || null,
      })
      .returning();

    return created;
  };

  return txOrExecutor ? run(txOrExecutor) : withTenant(schoolId, run);
}

export async function listChequeInstruments(schoolId: string) {
  return withTenant(schoolId, async (tx) => {
    const [rows, banks] = await Promise.all([
      tx.query.chequeInstruments.findMany({
        where: eq(chequeInstruments.schoolId, schoolId),
        orderBy: [desc(chequeInstruments.chequeDate), desc(chequeInstruments.createdAt)],
        limit: 200,
      }),
      tx.query.bankAccounts.findMany({
        where: and(eq(bankAccounts.schoolId, schoolId), eq(bankAccounts.isActive, true)),
        columns: { id: true, bankName: true, accountName: true, accountNumber: true },
        orderBy: [asc(bankAccounts.bankName)],
      }),
    ]);

    const bankMap = new Map(banks.map((b) => [b.id, `${b.bankName} — ${b.accountName}`]));

    let postDatedP = 0n;
    let depositedP = 0n;
    let clearedP = 0n;
    let bouncedP = 0n;

    const cheques: ChequeInstrumentView[] = rows.map((r) => {
      const amtP = toPaise(r.amount);
      if (r.status === "POST_DATED") postDatedP += amtP;
      else if (r.status === "DEPOSITED") depositedP += amtP;
      else if (r.status === "CLEARED") clearedP += amtP;
      else if (r.status === "BOUNCED") bouncedP += amtP;

      return {
        id: r.id,
        direction: r.direction,
        chequeNumber: r.chequeNumber,
        chequeDate: r.chequeDate,
        isPostDated: Boolean(r.isPostDated),
        bankName: r.bankName ?? null,
        drawnOnBank: r.drawnOnBank ?? null,
        amount: r.amount,
        partyType: r.partyType ?? null,
        partyId: r.partyId ?? null,
        partyName: r.partyName ?? null,
        studentFeeInvoiceIds: Array.isArray(r.studentFeeInvoiceIds)
          ? r.studentFeeInvoiceIds
          : [],
        bankAccountId: r.bankAccountId ?? null,
        bankAccountLabel: r.bankAccountId ? bankMap.get(r.bankAccountId) || null : null,
        voucherId: r.voucherId ?? null,
        paymentId: r.paymentId ?? null,
        status: r.status,
        bounceReason: r.bounceReason ?? null,
        bankCharges: fromPaise(BigInt(r.bankChargesPaise || 0)),
        bouncePenaltyInvoiceId: r.bouncePenaltyInvoiceId ?? null,
        depositedAt: r.depositedAt ? r.depositedAt.toISOString() : null,
        clearedAt: r.clearedAt ? r.clearedAt.toISOString() : null,
        bouncedAt: r.bouncedAt ? r.bouncedAt.toISOString() : null,
      };
    });

    return {
      cheques,
      bankAccounts: banks,
      summary: {
        postDatedTotal: fromPaise(postDatedP),
        depositedTotal: fromPaise(depositedP),
        clearedTotal: fromPaise(clearedP),
        bouncedTotal: fromPaise(bouncedP),
      },
    };
  });
}

export async function depositChequeInstrument(
  schoolId: string,
  chequeId: string,
  bankAccountId: string | null,
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const chq = await tx.query.chequeInstruments.findFirst({
      where: and(eq(chequeInstruments.id, chequeId), eq(chequeInstruments.schoolId, schoolId)),
    });
    if (!chq) throw new Error("Cheque instrument not found.");
    if (chq.status !== "POST_DATED") {
      throw new Error(`Cannot deposit cheque in ${chq.status} state.`);
    }

    const now = new Date();
    const [updated] = await tx
      .update(chequeInstruments)
      .set({
        status: "DEPOSITED",
        depositedAt: now,
        bankAccountId: bankAccountId || chq.bankAccountId || null,
        updatedAt: now,
      })
      .where(and(eq(chequeInstruments.id, chequeId), eq(chequeInstruments.schoolId, schoolId)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "accountant@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "cheque_instruments",
      recordId: chequeId,
      purposeId: "cheque_deposit",
      ipAddress: "0.0.0.0",
      userAgent: "ChequeAndPettyCashService",
      metadata: { chequeNumber: chq.chequeNumber, bankAccountId },
    });

    return updated;
  });
}

export async function clearChequeInstrument(
  schoolId: string,
  chequeId: string,
  actor: { userId: string; email: string; role: string },
  clearingDate?: string,
) {
  const existing = await withTenant(schoolId, async (tx) =>
    tx.query.chequeInstruments.findFirst({
      where: and(eq(chequeInstruments.id, chequeId), eq(chequeInstruments.schoolId, schoolId)),
    }),
  );
  if (!existing) throw new Error("Cheque instrument not found.");
  if (existing.status === "BOUNCED" || existing.status === "CANCELLED") {
    throw new Error(`Cannot clear a ${existing.status} cheque.`);
  }
  if (existing.status === "CLEARED") {
    return existing;
  }

  // If backed by an APPROVED Post-Dated Voucher, clear the PDC voucher to General Ledger first
  if (existing.voucherId) {
    const linkedVoucher = await withTenant(schoolId, async (tx) =>
      tx.query.vouchers.findFirst({
        where: and(
          eq(vouchers.id, existing.voucherId!),
          eq(vouchers.schoolId, schoolId),
        ),
        columns: { id: true, status: true, isPostDated: true },
      }),
    );
    if (linkedVoucher?.status === "APPROVED" && linkedVoucher.isPostDated) {
      await clearPostDatedVoucher(schoolId, linkedVoucher.id, actor, clearingDate);
    }
  }

  return withTenant(schoolId, async (tx) => {
    const now = new Date();
    const [updated] = await tx
      .update(chequeInstruments)
      .set({
        status: "CLEARED",
        clearedAt: clearingDate ? new Date(clearingDate) : now,
        updatedAt: now,
      })
      .where(and(eq(chequeInstruments.id, chequeId), eq(chequeInstruments.schoolId, schoolId)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "accountant@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "cheque_instruments",
      recordId: chequeId,
      purposeId: "cheque_clear",
      ipAddress: "0.0.0.0",
      userAgent: "ChequeAndPettyCashService",
      metadata: { chequeNumber: existing.chequeNumber, clearingDate },
    });

    return updated;
  });
}

async function deallocateInstallmentsForReversal(
  tx: any,
  schoolId: string,
  invoiceId: string,
  reversalPaise: bigint,
  now: Date,
) {
  if (reversalPaise <= 0n || !tx?.query?.feeInstallmentPlans?.findFirst) return;
  const plan = await tx.query.feeInstallmentPlans.findFirst({
    where: and(
      eq(feeInstallmentPlans.schoolId, schoolId),
      eq(feeInstallmentPlans.invoiceId, invoiceId),
      inArray(feeInstallmentPlans.status, ["ACTIVE", "COMPLETED"]),
    ),
  });
  if (!plan) return;

  const items = await tx.query.feeInstallmentItems.findMany({
    where: and(
      eq(feeInstallmentItems.schoolId, schoolId),
      eq(feeInstallmentItems.planId, plan.id),
    ),
    orderBy: [desc(feeInstallmentItems.sequenceNo)],
  });

  let remaining = reversalPaise;
  for (const item of items) {
    if (remaining <= 0n) break;
    const paidP = toPaise(item.paidAmount);
    if (paidP <= 0n) continue;
    const deductP = remaining >= paidP ? paidP : remaining;
    const nextPaidP = paidP - deductP;
    const nextStatus = nextPaidP <= 0n ? ("PENDING" as const) : ("PARTIAL" as const);
    await tx
      .update(feeInstallmentItems)
      .set({
        paidAmount: fromPaise(nextPaidP),
        status: nextStatus,
        updatedAt: now,
      })
      .where(
        and(eq(feeInstallmentItems.id, item.id), eq(feeInstallmentItems.schoolId, schoolId)),
      );
    remaining -= deductP;
  }

  if (plan.status === "COMPLETED") {
    await tx
      .update(feeInstallmentPlans)
      .set({ status: "ACTIVE", updatedAt: now })
      .where(
        and(
          eq(feeInstallmentPlans.id, plan.id),
          eq(feeInstallmentPlans.schoolId, schoolId),
        ),
      );
  }
}

/**
 * Atomic Tally-grade Cheque Bounce / Dishonour Engine:
 * 1. Marks cheque BOUNCED cleanly.
 * 2. Reverses inward Fee Payments + reopens Fee Invoices + reverts Installments + syncs Carry-Forward dues.
 * 3. Reverses linked non-fee Voucher or voids unposted PDC.
 * 4. Optionally assesses a Cheque Bounce Penalty Invoice on the student AND/OR posts Bank Charges (5210).
 */
export async function bounceChequeInstrument(
  schoolId: string,
  chequeId: string,
  input: {
    reason: string;
    bankCharges?: number | undefined;
    penaltyFeeAmount?: number | undefined;
    penaltyDueDate?: string | undefined;
  },
  actor: { userId: string; email: string; role: string },
) {
  const cleanReason = (input.reason || "").trim();
  if (cleanReason.length < 3) {
    throw new Error("A bounce reason of at least 3 characters is required.");
  }

  const now = new Date();

  return withTenant(schoolId, async (tx) => {
    await assertAcademicYearNotLocked(schoolId, now, tx);
    const chq = await tx.query.chequeInstruments.findFirst({
      where: and(eq(chequeInstruments.id, chequeId), eq(chequeInstruments.schoolId, schoolId)),
    });
    if (!chq) throw new Error("Cheque instrument not found.");
    if (chq.status === "BOUNCED" || chq.status === "CANCELLED") {
      throw new Error(`Cheque #${chq.chequeNumber} is already ${chq.status}.`);
    }

    const bankChargesP = toPaise(input.bankCharges || 0);
    const penaltyP = toPaise(input.penaltyFeeAmount || 0);

    let reversedFeeTotalP = 0n;
    let resolvedStudentId: string | null =
      chq.partyType === "STUDENT" && chq.partyId ? chq.partyId : null;
    let resolvedAcademicYearId: string | null = null;
    let bouncePenaltyInvoiceId: string | null = null;
    let reversalVoucherNumber: string | null = null;

    // 1. Reverse Fee Receipt(s) & reopen Student Invoices + Installments
    if (chq.paymentId) {
      const targetPayment = await tx.query.feePayments.findFirst({
        where: and(
          eq(feePayments.id, chq.paymentId),
          eq(feePayments.schoolId, schoolId),
        ),
      });

      if (targetPayment && !targetPayment.isCancelled && targetPayment.status !== "REVERSED") {
        resolvedStudentId = targetPayment.studentId;
        const siblingPayments = targetPayment.receiptGroupId
          ? await tx.query.feePayments.findMany({
              where: and(
                eq(feePayments.schoolId, schoolId),
                eq(feePayments.receiptGroupId, targetPayment.receiptGroupId),
                eq(feePayments.isCancelled, false),
              ),
            })
          : [targetPayment];

        const toReverse = siblingPayments.length > 0 ? siblingPayments : [targetPayment];

        for (const p of toReverse) {
          const amtP = toPaise(p.amountPaid);
          reversedFeeTotalP += amtP;

          if (p.feeInvoiceId) {
            const inv = await tx.query.feeInvoices.findFirst({
              where: and(eq(feeInvoices.id, p.feeInvoiceId), eq(feeInvoices.schoolId, schoolId)),
            });
            if (inv) {
              resolvedAcademicYearId = resolvedAcademicYearId || inv.academicYearId;
              const netP = toPaise(inv.netAmount);
              const prevPaidP = toPaise(inv.paidAmount);
              const prevBalP = toPaise(inv.balanceAmount);
              const revertedPaidP = prevPaidP > amtP ? prevPaidP - amtP : 0n;
              const rawBalP = prevBalP + amtP;
              const revertedBalP = rawBalP > netP ? netP : rawBalP;
              const isPastDue = inv.dueDate && new Date(inv.dueDate).getTime() < now.getTime();
              const revertedStatus =
                revertedBalP >= netP ? (isPastDue ? "OVERDUE" : "PENDING") : "PARTIAL";

              await tx
                .update(feeInvoices)
                .set({
                  paidAmount: fromPaise(revertedPaidP),
                  balanceAmount: fromPaise(revertedBalP),
                  status: revertedStatus as any,
                  updatedAt: now,
                })
                .where(and(eq(feeInvoices.id, inv.id), eq(feeInvoices.schoolId, schoolId)));

              await deallocateInstallmentsForReversal(tx, schoolId, inv.id, amtP, now);
            }
          }

          await tx
            .update(feePayments)
            .set({
              status: "REVERSED",
              isCancelled: true,
              cancelledAt: now,
              cancelledById: actor.userId,
              cancellationReason: `Cheque Bounce #${chq.chequeNumber}: ${cleanReason}`,
              updatedAt: now,
            })
            .where(and(eq(feePayments.id, p.id), eq(feePayments.schoolId, schoolId)));
        }

        if (resolvedStudentId) {
          await syncCarryForwardStatusForStudents(schoolId, [resolvedStudentId], tx);
        }

        if (reversedFeeTotalP > 0n) {
          const drId = await getStudentReceivableChartAccountId(schoolId, tx);
          const crId = chq.bankAccountId
            ? await getBankAccountChartAccountId(schoolId, chq.bankAccountId, tx)
            : await getCashMainChartAccountId(schoolId, tx);
          const amtStr = fromPaise(reversedFeeTotalP);

          const rev = await postSystemVoucher({
            schoolId,
            voucherType: "JOURNAL",
            voucherDate: now,
            narration: `Cheque Bounce Reversal #${chq.chequeNumber} (${cleanReason})`,
            partyType: "STUDENT",
            partyId: resolvedStudentId,
            sourceType: "REFUND",
            sourceId: targetPayment.id,
            bankAccountId: chq.bankAccountId || null,
            instrumentNumber: chq.chequeNumber,
            instrumentDate: chq.chequeDate,
            actorUserId: actor.userId,
            lines: [
              {
                accountId: drId,
                debitAmount: amtStr,
                particulars: `Cheque Dishonour Reversal #${chq.chequeNumber}`,
              },
              {
                accountId: crId,
                creditAmount: amtStr,
                particulars: `Bank/Cash Dishonour Reversal #${chq.chequeNumber}`,
              },
            ],
            tx,
          });
          reversalVoucherNumber = rev?.voucher?.voucherNumber || null;

          if (chq.bankAccountId && chq.status === "CLEARED" && !rev?.alreadyExisted) {
            await tx
              .update(bankAccounts)
              .set({
                currentBalance: sql`${bankAccounts.currentBalance} - ${amtStr}`,
                updatedAt: now,
              })
              .where(
                and(
                  eq(bankAccounts.id, chq.bankAccountId),
                  eq(bankAccounts.schoolId, schoolId),
                ),
              );
          }
        }
      }
    } else if (chq.voucherId) {
      // 2. Reverse linked non-fee Voucher inside the same transaction
      const origVoucher = await tx.query.vouchers.findFirst({
        where: and(eq(vouchers.id, chq.voucherId), eq(vouchers.schoolId, schoolId)),
        with: { lines: true },
      });
      if (origVoucher && origVoucher.status !== "CANCELLED") {
        await tx
          .update(vouchers)
          .set({
            status: "CANCELLED",
            rejectionReason: `Cheque Bounce #${chq.chequeNumber}: ${cleanReason}`,
            updatedAt: now,
          })
          .where(and(eq(vouchers.id, origVoucher.id), eq(vouchers.schoolId, schoolId)));

        if (origVoucher.status === "POSTED" && origVoucher.lines?.length >= 2) {
          const rev = await postSystemVoucher({
            schoolId,
            voucherType: "JOURNAL",
            voucherDate: now,
            narration: `Cheque Bounce Reversal of ${origVoucher.voucherNumber} (#${chq.chequeNumber}): ${cleanReason}`,
            partyType: (origVoucher.partyType as any) || "OTHER",
            partyId: origVoucher.partyId || null,
            sourceType: "ADJUSTMENT",
            sourceId: origVoucher.id,
            bankAccountId: origVoucher.bankAccountId || null,
            instrumentNumber: chq.chequeNumber,
            instrumentDate: chq.chequeDate,
            actorUserId: actor.userId,
            lines: origVoucher.lines.map((l) => ({
              accountId: l.accountId,
              costCentreId: l.costCentreId || null,
              debitAmount: Number(l.creditAmount) > 0 ? l.creditAmount : 0,
              creditAmount: Number(l.debitAmount) > 0 ? l.debitAmount : 0,
              particulars: `Cheque Bounce Reversal: ${origVoucher.voucherNumber}`,
            })),
            tx,
          });
          reversalVoucherNumber = rev?.voucher?.voucherNumber || null;

          if (origVoucher.bankAccountId) {
            const deltaSign = origVoucher.voucherType === "PAYMENT" ? "+" : "-";
            const amtStr = Number(origVoucher.amount).toFixed(2);
            await tx
              .update(bankAccounts)
              .set({
                currentBalance:
                  deltaSign === "+"
                    ? sql`${bankAccounts.currentBalance} + ${amtStr}`
                    : sql`${bankAccounts.currentBalance} - ${amtStr}`,
                updatedAt: now,
              })
              .where(
                and(
                  eq(bankAccounts.id, origVoucher.bankAccountId),
                  eq(bankAccounts.schoolId, schoolId),
                ),
              );
          }
        }
      }
    }

    // 3. Optional Student Cheque Bounce Penalty Invoice
    if (penaltyP > 0n && resolvedStudentId) {
      if (!resolvedAcademicYearId && tx.query?.academicYears?.findFirst) {
        const activeAy = await tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, schoolId),
            eq(academicYears.isActive, true),
          ),
          columns: { id: true },
        });
        resolvedAcademicYearId = activeAy?.id || null;
      }

      if (resolvedAcademicYearId) {
        const penaltyAmtStr = fromPaise(penaltyP);
        const penaltyInvNumber = `CHQ-BNC-${Date.now().toString().slice(-6)}`;
        const [penaltyInv] = await tx
          .insert(feeInvoices)
          .values({
            schoolId,
            studentId: resolvedStudentId,
            academicYearId: resolvedAcademicYearId,
            invoiceNumber: penaltyInvNumber,
            grossAmount: penaltyAmtStr,
            discountAmount: "0.00",
            lateFeeAmount: "0.00",
            taxAmount: "0.00",
            netAmount: penaltyAmtStr,
            paidAmount: "0.00",
            balanceAmount: penaltyAmtStr,
            dueDate: input.penaltyDueDate ? new Date(input.penaltyDueDate) : now,
            status: "PENDING",
            term: "ONE_TIME",
            concessionDetails: {
              kind: "CHEQUE_BOUNCE_PENALTY",
              chequeId: chq.id,
              chequeNumber: chq.chequeNumber,
              reason: cleanReason,
            },
          })
          .returning({ id: feeInvoices.id });
        bouncePenaltyInvoiceId = penaltyInv?.id || null;
        if (penaltyInv?.id && penaltyP > 0n) {
          const { postFeeInvoiceAccrualVoucher } = await import("./erpAccountingPostingService");
          await postFeeInvoiceAccrualVoucher(
            schoolId,
            {
              invoiceId: penaltyInv.id,
              studentId: resolvedStudentId,
              invoiceNumber: penaltyInvNumber,
              netAmount: penaltyAmtStr,
              taxAmount: "0.00",
              isRefundable: false,
              academicYearId: resolvedAcademicYearId,
            },
            null,
            tx,
          );
        }
      }
    }

    // 4. Optional Bank Charges Voucher (Dr 5210 Bank Charges / Cr Bank)
    if (bankChargesP > 0n) {
      const bankChargeDrId = await getBankChargesChartAccountId(schoolId, tx);
      const bankChargeCrId = chq.bankAccountId
        ? await getBankAccountChartAccountId(schoolId, chq.bankAccountId, tx)
        : await getCashMainChartAccountId(schoolId, tx);
      const chgStr = fromPaise(bankChargesP);

      await postSystemVoucher({
        schoolId,
        voucherType: "PAYMENT",
        voucherDate: now,
        narration: `Bank Cheque Return Charges for #${chq.chequeNumber} (${cleanReason})`,
        partyType: (chq.partyType as any) || "OTHER",
        partyId: chq.partyId || null,
        sourceType: "ADJUSTMENT",
        sourceId: chq.id,
        bankAccountId: chq.bankAccountId || null,
        instrumentNumber: chq.chequeNumber,
        instrumentDate: chq.chequeDate,
        actorUserId: actor.userId,
        lines: [
          {
            accountId: bankChargeDrId,
            debitAmount: chgStr,
            particulars: `Cheque Return Bank Charges #${chq.chequeNumber}`,
          },
          {
            accountId: bankChargeCrId,
            creditAmount: chgStr,
            particulars: `Bank Debit #${chq.chequeNumber}`,
          },
        ],
        tx,
      });

      if (chq.bankAccountId) {
        await tx
          .update(bankAccounts)
          .set({
            currentBalance: sql`${bankAccounts.currentBalance} - ${chgStr}`,
            updatedAt: now,
          })
          .where(
            and(
              eq(bankAccounts.id, chq.bankAccountId),
              eq(bankAccounts.schoolId, schoolId),
            ),
          );
      }
    }

    const [bounced] = await tx
      .update(chequeInstruments)
      .set({
        status: "BOUNCED",
        bouncedAt: now,
        bounceReason: cleanReason,
        bankChargesPaise: Number(bankChargesP),
        bouncePenaltyInvoiceId,
        updatedAt: now,
      })
      .where(and(eq(chequeInstruments.id, chequeId), eq(chequeInstruments.schoolId, schoolId)))
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "accountant@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "cheque_instruments",
      recordId: chequeId,
      purposeId: "cheque_bounced",
      ipAddress: "0.0.0.0",
      userAgent: "ChequeAndPettyCashService",
      metadata: {
        chequeNumber: chq.chequeNumber,
        reason: cleanReason,
        reversedFeeAmount: fromPaise(reversedFeeTotalP),
        bankCharges: fromPaise(bankChargesP),
        bouncePenaltyInvoiceId,
        reversalVoucherNumber,
      },
    });

    return {
      cheque: bounced,
      reversedFeeAmount: fromPaise(reversedFeeTotalP),
      bouncePenaltyInvoiceId,
      reversalVoucherNumber,
    };
  });
}

// ─── Petty Cash Imprest Control ───────────────────────────────────────────────

export async function getPettyCashDashboardData(schoolId: string) {
  return withTenant(schoolId, async (tx) => {
    const pettyCoaId = await getPettyCashChartAccountId(schoolId, tx);

    let imprest = await tx.query.pettyCashImprests.findFirst({
      where: and(
        eq(pettyCashImprests.schoolId, schoolId),
        eq(pettyCashImprests.isActive, true),
      ),
    });

    if (!imprest) {
      const [created] = await tx
        .insert(pettyCashImprests)
        .values({
          schoolId,
          custodianName: "Accounts & Front Office Cashier",
          coaAccountId: pettyCoaId,
          floatLimit: "5000.00",
          currentBalance: "0.00",
          isActive: true,
        })
        .returning();
      imprest = created!;
    }

    const [banks, coaRows, centres, recentLedgerRows] = await Promise.all([
      tx.query.bankAccounts.findMany({
        where: and(eq(bankAccounts.schoolId, schoolId), eq(bankAccounts.isActive, true)),
        columns: { id: true, bankName: true, accountName: true, currentBalance: true },
        orderBy: [asc(bankAccounts.bankName)],
      }),
      tx.query.chartOfAccounts.findMany({
        where: and(
          eq(chartOfAccounts.schoolId, schoolId),
          eq(chartOfAccounts.isActive, true),
        ),
        columns: { id: true, code: true, name: true, type: true },
        orderBy: [asc(chartOfAccounts.code)],
      }),
      tx.query.costCentres.findMany({
        where: and(eq(costCentres.schoolId, schoolId), eq(costCentres.isActive, true)),
        columns: { id: true, code: true, name: true },
        orderBy: [asc(costCentres.code)],
      }),
      tx.query.accountLedgerTransactions.findMany({
        where: eq(accountLedgerTransactions.schoolId, schoolId),
        orderBy: [desc(accountLedgerTransactions.transactionDate)],
        limit: 150,
      }),
    ]);

    const pettyEntries = recentLedgerRows
      .filter(
        (r) => r.debitAccountId === pettyCoaId || r.creditAccountId === pettyCoaId,
      )
      .slice(0, 40)
      .map((r) => ({
        id: r.id,
        transactionNumber: r.transactionNumber,
        transactionDate: r.transactionDate.toISOString().slice(0, 10),
        side: r.debitAccountId === pettyCoaId ? ("RECEIPT" as const) : ("PAYMENT" as const),
        amount: r.amount,
        description: r.description || r.sourceType,
      }));

    return {
      imprest: {
        id: imprest.id,
        custodianName: imprest.custodianName,
        coaAccountId: imprest.coaAccountId,
        floatLimit: imprest.floatLimit,
        currentBalance: imprest.currentBalance,
        lastReplenishedAt: imprest.lastReplenishedAt
          ? imprest.lastReplenishedAt.toISOString()
          : null,
      },
      bankAccounts: banks,
      expenseAccounts: coaRows.filter((a) => a.type === "EXPENSE"),
      costCentres: centres,
      recentEntries: pettyEntries,
    };
  });
}

export async function replenishPettyCashFromBank(
  schoolId: string,
  input: {
    bankAccountId: string;
    amount: number;
    voucherDate?: string | undefined;
    narration?: string | undefined;
  },
  actor: { userId: string; email: string; role: string },
) {
  const amtP = toPaise(input.amount);
  if (amtP <= 0n) throw new Error("Replenishment amount must be positive.");
  const dateObj = input.voucherDate ? new Date(input.voucherDate) : new Date();

  return withTenant(schoolId, async (tx) => {
    await assertAcademicYearNotLocked(schoolId, dateObj, tx);
    const pettyCoaId = await getPettyCashChartAccountId(schoolId, tx);
    let imprest = await tx.query.pettyCashImprests.findFirst({
      where: and(
        eq(pettyCashImprests.schoolId, schoolId),
        eq(pettyCashImprests.isActive, true),
      ),
    });
    if (!imprest) {
      const [created] = await tx
        .insert(pettyCashImprests)
        .values({
          schoolId,
          custodianName: "Accounts & Front Office Cashier",
          coaAccountId: pettyCoaId,
          floatLimit: "5000.00",
          currentBalance: "0.00",
          isActive: true,
        })
        .returning();
      imprest = created!;
    }

    const bankCoaId = await getBankAccountChartAccountId(
      schoolId,
      input.bankAccountId,
      tx,
    );
    const amtStr = fromPaise(amtP);
    const nextBalP = toPaise(imprest.currentBalance) + amtP;

    const posted = await postSystemVoucher({
      schoolId,
      voucherType: "CONTRA",
      voucherDate: dateObj,
      narration:
        input.narration?.trim() ||
        `Petty Cash Imprest Replenishment (₹${amtStr})`,
      partyType: "OTHER",
      sourceType: "ADJUSTMENT",
      sourceId: crypto.randomUUID(),
      bankAccountId: input.bankAccountId,
      actorUserId: actor.userId,
      lines: [
        {
          accountId: pettyCoaId,
          debitAmount: amtStr,
          particulars: "Petty Cash Float Replenishment",
        },
        {
          accountId: bankCoaId,
          creditAmount: amtStr,
          particulars: "Bank Withdrawal for Petty Cash",
        },
      ],
      tx,
    });

    await tx
      .update(pettyCashImprests)
      .set({
        currentBalance: fromPaise(nextBalP),
        lastReplenishedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(eq(pettyCashImprests.id, imprest.id), eq(pettyCashImprests.schoolId, schoolId)),
      );

    await tx
      .update(bankAccounts)
      .set({
        currentBalance: sql`${bankAccounts.currentBalance} - ${amtStr}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(bankAccounts.id, input.bankAccountId),
          eq(bankAccounts.schoolId, schoolId),
        ),
      );

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "accountant@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "petty_cash_imprests",
      recordId: imprest.id,
      purposeId: "petty_cash_replenish",
      ipAddress: "0.0.0.0",
      userAgent: "ChequeAndPettyCashService",
      metadata: {
        amount: amtStr,
        bankAccountId: input.bankAccountId,
        voucherNumber: posted?.voucher?.voucherNumber,
      },
    });

    return {
      voucherNumber: posted?.voucher?.voucherNumber || "",
      newBalance: fromPaise(nextBalP),
    };
  });
}

export async function recordPettyCashVoucher(
  schoolId: string,
  input: {
    expenseAccountId: string;
    amount: number;
    payeeName: string;
    billReference?: string | undefined;
    costCentreId?: string | undefined;
    voucherDate?: string | undefined;
    narration: string;
  },
  actor: { userId: string; email: string; role: string },
) {
  const amtP = toPaise(input.amount);
  if (amtP <= 0n) throw new Error("Petty cash expense amount must be positive.");
  const cleanNarration = input.narration.trim();
  if (cleanNarration.length < 3) throw new Error("Narration is required.");

  const dateObj = input.voucherDate ? new Date(input.voucherDate) : new Date();

  return withTenant(schoolId, async (tx) => {
    await assertAcademicYearNotLocked(schoolId, dateObj, tx);
    const pettyCoaId = await getPettyCashChartAccountId(schoolId, tx);
    const imprest = await tx.query.pettyCashImprests.findFirst({
      where: and(
        eq(pettyCashImprests.schoolId, schoolId),
        eq(pettyCashImprests.isActive, true),
      ),
    });
    if (!imprest) {
      throw new Error("Petty cash imprest is not initialized. Replenish from Bank first.");
    }

    const currentBalP = toPaise(imprest.currentBalance);
    if (amtP > currentBalP) {
      throw new Error(
        `Insufficient petty cash balance (Available ₹${fromPaise(currentBalP)}, requested ₹${fromPaise(amtP)}). Replenish from bank first.`,
      );
    }

    const amtStr = fromPaise(amtP);
    const nextBalP = currentBalP - amtP;

    const posted = await postSystemVoucher({
      schoolId,
      voucherType: "PAYMENT",
      voucherDate: dateObj,
      narration: `${cleanNarration} — Payee: ${input.payeeName.trim()}`,
      partyType: "OTHER",
      sourceType: "ADJUSTMENT",
      sourceId: crypto.randomUUID(),
      costCentreId: input.costCentreId || null,
      billReference: input.billReference?.trim() || null,
      actorUserId: actor.userId,
      lines: [
        {
          accountId: input.expenseAccountId,
          costCentreId: input.costCentreId || null,
          debitAmount: amtStr,
          particulars: cleanNarration,
        },
        {
          accountId: pettyCoaId,
          creditAmount: amtStr,
          particulars: `Petty Cash Paid (${input.payeeName.trim()})`,
        },
      ],
      tx,
    });

    await tx
      .update(pettyCashImprests)
      .set({
        currentBalance: fromPaise(nextBalP),
        updatedAt: new Date(),
      })
      .where(
        and(eq(pettyCashImprests.id, imprest.id), eq(pettyCashImprests.schoolId, schoolId)),
      );

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "accountant@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "petty_cash_imprests",
      recordId: imprest.id,
      purposeId: "petty_cash_expense",
      ipAddress: "0.0.0.0",
      userAgent: "ChequeAndPettyCashService",
      metadata: {
        amount: amtStr,
        payeeName: input.payeeName.trim(),
        voucherNumber: posted?.voucher?.voucherNumber,
      },
    });

    return {
      voucherNumber: posted?.voucher?.voucherNumber || "",
      newBalance: fromPaise(nextBalP),
    };
  });
}

export async function updatePettyCashSettings(
  schoolId: string,
  input: { floatLimit: number; custodianName: string },
  actor: { userId: string; email: string; role: string },
) {
  const floatP = toPaise(input.floatLimit);
  if (floatP < 0n) throw new Error("Float limit cannot be negative.");
  const custodianName = input.custodianName.trim();
  if (!custodianName) throw new Error("Custodian name is required.");

  return withTenant(schoolId, async (tx) => {
    const pettyCoaId = await getPettyCashChartAccountId(schoolId, tx);
    const existing = await tx.query.pettyCashImprests.findFirst({
      where: and(
        eq(pettyCashImprests.schoolId, schoolId),
        eq(pettyCashImprests.isActive, true),
      ),
    });

    if (existing) {
      await tx
        .update(pettyCashImprests)
        .set({
          floatLimit: fromPaise(floatP),
          custodianName,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(pettyCashImprests.id, existing.id),
            eq(pettyCashImprests.schoolId, schoolId),
          ),
        );
    } else {
      await tx.insert(pettyCashImprests).values({
        schoolId,
        custodianName,
        coaAccountId: pettyCoaId,
        floatLimit: fromPaise(floatP),
        currentBalance: "0.00",
        isActive: true,
      });
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "petty_cash_imprests",
      recordId: existing?.id || pettyCoaId,
      purposeId: "petty_cash_settings",
      ipAddress: "0.0.0.0",
      userAgent: "ChequeAndPettyCashService",
      metadata: { floatLimit: fromPaise(floatP), custodianName },
    });

    return { floatLimit: fromPaise(floatP), custodianName };
  });
}
