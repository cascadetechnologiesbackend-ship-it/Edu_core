"use server";

import { withTenant } from "@/db";
import {
  paymentGatewayLogs,
  accountLedgerTransactions,
  bankAccounts,
  feeInvoices,
  feePayments,
  feeRefunds,
} from "@/db/schema";
import { eq, and, inArray, or, sql } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { logFeeAuditEvent } from "@/lib/auditLogger";
import crypto from "crypto";
import {
  assertAcademicYearNotLocked,
  getBankAccountChartAccountId,
  getCashMainChartAccountId,
  getStudentReceivableChartAccountId,
  getGatewayFeesExpenseChartAccountId,
} from "@schoolmitra/backend/lib/chartOfAccountsEngine";
import { postSystemVoucher } from "@schoolmitra/backend/lib/voucherPostingService";
import { invalidateFinanceOnPayment } from "@/lib/financeCache";
import {
  captureGatewayPayment,
  fetchGatewayOrderPayments,
  fetchGatewayPayment,
  refundGatewayPayment,
} from "@/lib/razorpayGateway";
import {
  finalizeOnlineSettlementPostCommit,
  findExistingPaymentsForGatewayTx,
  parseGatewayMetadata,
  safeRevalidateFinancePaths,
  settleOnlineGatewayOrder,
} from "@/lib/onlinePaymentSettlementService";

/**
 * Queries Razorpay (live or local emulator) for the order's actual payments and
 * settles / updates SchoolMitra ERP state atomically if webhooks were missed.
 */
export async function syncGatewayOrderStatus(logId: string) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);

    const log = await withTenant(school.id, (tx) =>
      tx.query.paymentGatewayLogs.findFirst({
        where: and(
          eq(paymentGatewayLogs.id, logId),
          eq(paymentGatewayLogs.schoolId, school.id),
        ),
      }),
    );

    if (!log) return { success: false, message: "Gateway log not found." };
    if (!log.gatewayOrderId) {
      return { success: false, message: "Order ID missing on gateway log." };
    }

    const gwPayments = await fetchGatewayOrderPayments(log.gatewayOrderId);
    if (!gwPayments || gwPayments.length === 0) {
      return {
        success: true,
        status: log.status,
        message: "No payment attempts recorded on Razorpay for this order yet.",
      };
    }

    const capturedOrAuthorized =
      gwPayments.find((p) => p.status === "captured") ||
      gwPayments.find((p) => p.status === "authorized");

    if (capturedOrAuthorized) {
      let payment = capturedOrAuthorized;
      if (payment.status === "authorized") {
        payment = await captureGatewayPayment(
          payment.id,
          payment.amount || Math.round(parseFloat(log.amount || "0") * 100),
          payment.currency || "INR",
        );
      }

      if (log.status === "PAID") {
        if (payment.refund_status === "full" || payment.status === "refunded") {
          const meta = parseGatewayMetadata(log.webhookPayload);
          await withTenant(school.id, (tx) =>
            tx
              .update(paymentGatewayLogs)
              .set({
                status: "REFUNDED",
                webhookPayload: JSON.stringify({
                  ...meta,
                  lastEvent: "sync.refunded",
                }),
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(paymentGatewayLogs.id, log.id),
                  eq(paymentGatewayLogs.schoolId, school.id),
                ),
              ),
          );
          safeRevalidateFinancePaths();
          return {
            success: true,
            status: "REFUNDED",
            message: "Gateway shows full refund processed; log updated.",
          };
        }
        return {
          success: true,
          status: "PAID",
          message: `Gateway payment #${payment.id} is already captured and synced.`,
        };
      }

      const settlement = await withTenant(school.id, (tx) =>
        settleOnlineGatewayOrder({
          tx,
          log,
          paymentId: payment.id,
          signature: null,
          feeAmountInr:
            typeof payment.fee === "number" ? payment.fee / 100 : undefined,
          webhookData: {
            id: payment.id,
            order_id: payment.order_id,
            amount: payment.amount,
            fee: payment.fee,
            tax: payment.tax,
            method: payment.method,
            currency: payment.currency,
            lastEvent: "sync.captured",
          },
          sourceChannel: "SYNC",
          actorUserId: ctx.userId,
          actorRole: ctx.role,
          methodLabel: payment.method || null,
        }),
      );

      if (settlement && !settlement.alreadyProcessed) {
        await finalizeOnlineSettlementPostCommit({
          schoolId: school.id,
          paymentIds: settlement.paymentIds,
          invoiceIds: settlement.invoiceIds,
        });
      }

      return {
        success: true,
        status: "PAID",
        message: `Synced payment #${payment.id}: invoices, receipt, voucher & ledger updated.`,
      };
    }

    const latestFailed = gwPayments.find((p) => p.status === "failed");
    if (latestFailed && log.status !== "PAID" && log.status !== "REFUNDED") {
      const meta = parseGatewayMetadata(log.webhookPayload);
      await withTenant(school.id, (tx) =>
        tx
          .update(paymentGatewayLogs)
          .set({
            status: "FAILED",
            gatewayPaymentId: latestFailed.id,
            webhookPayload: JSON.stringify({
              ...meta,
              lastEvent: "sync.failed",
              error_code: latestFailed.error_code ?? null,
              error_description: latestFailed.error_description ?? null,
              error_reason: latestFailed.error_reason ?? null,
            }),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(paymentGatewayLogs.id, log.id),
              eq(paymentGatewayLogs.schoolId, school.id),
            ),
          ),
      );
      safeRevalidateFinancePaths();
      return {
        success: true,
        status: "FAILED",
        message: `Synced failed gateway attempt (${latestFailed.error_description || latestFailed.error_reason || "Declined"}).`,
      };
    }

    return {
      success: true,
      status: log.status,
      message: "Checked gateway status; no status change required.",
    };
  } catch (error: any) {
    return { success: false, message: error.message || "Gateway sync failed" };
  }
}

export async function reconcileOnlinePayment(logId: string) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);

    const preLog = await withTenant(school.id, (tx) =>
      tx.query.paymentGatewayLogs.findFirst({
        where: and(
          eq(paymentGatewayLogs.id, logId),
          eq(paymentGatewayLogs.schoolId, school.id),
        ),
      }),
    );

    if (!preLog) return { success: false, message: "Gateway log not found" };

    if (preLog.status !== "PAID") {
      return { success: false, message: "Only successful payments can be reconciled" };
    }

    const totalAmount = parseFloat(preLog.amount);
    const feeAmount = parseFloat(preLog.feeAmount || "0");
    const netAmount = Math.max(0, totalAmount - feeAmount);
    const meta = parseGatewayMetadata(preLog.webhookPayload);

    let settledVoucherNumber: string | null = null;
    const invoiceIdsToInvalidate: string[] = preLog.feeInvoiceId ? [preLog.feeInvoiceId] : [];
    if (Array.isArray(meta.invoiceIds)) {
      for (const id of meta.invoiceIds) {
        if (typeof id === "string" && !invoiceIdsToInvalidate.includes(id)) {
          invoiceIdsToInvalidate.push(id);
        }
      }
    }

    await withTenant(school.id, async (tx) => {
      // Enforce fiscal lock invariant inside tenant tx (ACC-06)
      await assertAcademicYearNotLocked(school.id, new Date(), tx);

      const [lockedLog] = await tx
        .select()
        .from(paymentGatewayLogs)
        .where(
          and(
            eq(paymentGatewayLogs.id, logId),
            eq(paymentGatewayLogs.schoolId, school.id),
            eq(paymentGatewayLogs.status, "PAID"),
          ),
        )
        .for("update");

      if (!lockedLog) {
        throw new Error("Gateway log is not in PAID status or not found.");
      }

      const candidateSourceIds: string[] = [lockedLog.id];
      if (Array.isArray(meta.paymentIds)) {
        for (const pid of meta.paymentIds) {
          if (typeof pid === "string") candidateSourceIds.push(pid);
        }
      }
      if (lockedLog.gatewayPaymentId) {
        const linkedPayments = await findExistingPaymentsForGatewayTx(
          school.id,
          lockedLog.gatewayPaymentId,
          tx,
        );
        for (const pmt of linkedPayments) {
          if (pmt?.id && !candidateSourceIds.includes(pmt.id)) {
            candidateSourceIds.push(pmt.id);
          }
        }
      }

      const existingInTx = await tx.query.accountLedgerTransactions.findFirst({
        where: and(
          eq(accountLedgerTransactions.schoolId, school.id),
          inArray(accountLedgerTransactions.sourceId, candidateSourceIds),
        ),
      });

      if (existingInTx || meta.ledgerSynced) {
        throw new Error("Transaction already reconciled in ledger");
      }

      const preferredBankId =
        typeof meta.bankAccountId === "string" ? meta.bankAccountId : null;
      const primaryBank =
        (preferredBankId
          ? await tx.query.bankAccounts.findFirst({
            where: and(
              eq(bankAccounts.id, preferredBankId),
              eq(bankAccounts.schoolId, school.id),
              eq(bankAccounts.isActive, true),
            ),
          })
          : null) ||
        (await tx.query.bankAccounts.findFirst({
          where: and(
            eq(bankAccounts.schoolId, school.id),
            eq(bankAccounts.isActive, true),
          ),
        }));

      const primaryBankId = primaryBank ? primaryBank.id : null;
      if (primaryBankId) {
        await tx
          .update(bankAccounts)
          .set({
            currentBalance: sql`${bankAccounts.currentBalance} + ${netAmount.toFixed(2)}`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(bankAccounts.id, primaryBankId),
              eq(bankAccounts.schoolId, school.id),
            ),
          );
      }

      const bankChartAccountId = primaryBankId
        ? await getBankAccountChartAccountId(school.id, primaryBankId, tx)
        : await getCashMainChartAccountId(school.id, tx);
      const studentReceivableAccountId = await getStudentReceivableChartAccountId(school.id, tx);

      const voucherLines: Array<{
        accountId: string;
        debitAmount?: string;
        creditAmount?: string;
        particulars: string;
      }> = [];

      if (feeAmount > 0 && netAmount > 0) {
        const gatewayFeesExpenseAccountId = await getGatewayFeesExpenseChartAccountId(school.id, tx);
        voucherLines.push(
          {
            accountId: bankChartAccountId,
            debitAmount: netAmount.toFixed(2),
            particulars: `Online Gateway Net Settlement (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}`,
          },
          {
            accountId: gatewayFeesExpenseAccountId,
            debitAmount: feeAmount.toFixed(2),
            particulars: `Gateway Processing Fee (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}`,
          },
          {
            accountId: studentReceivableAccountId,
            creditAmount: totalAmount.toFixed(2),
            particulars: `Student Receivable Settlement`,
          },
        );
      } else {
        voucherLines.push(
          {
            accountId: bankChartAccountId,
            debitAmount: totalAmount.toFixed(2),
            particulars: `Online Gateway Settlement (${lockedLog.gateway}) - Payment ID: ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}`,
          },
          {
            accountId: studentReceivableAccountId,
            creditAmount: totalAmount.toFixed(2),
            particulars: `Student Receivable Settlement`,
          },
        );
      }

      let linkedStudentId: string | null = null;
      if (lockedLog.feeInvoiceId) {
        const inv = await tx.query.feeInvoices.findFirst({
          where: and(
            eq(feeInvoices.id, lockedLog.feeInvoiceId),
            eq(feeInvoices.schoolId, school.id),
          ),
        });
        linkedStudentId = inv?.studentId ?? null;
      }

      const voucherRes = await postSystemVoucher({
        schoolId: school.id,
        voucherType: "RECEIPT",
        voucherDate: new Date(),
        narration: `Manual Gateway Reconciliation (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}`,
        partyType: linkedStudentId ? "STUDENT" : null,
        partyId: linkedStudentId,
        sourceType: "FEE_PAYMENT",
        sourceId: lockedLog.id,
        bankAccountId: primaryBankId,
        actorUserId: ctx.userId,
        lines: voucherLines,
        tx,
      });

      settledVoucherNumber = voucherRes?.voucher?.voucherNumber ?? null;

      await tx
        .update(paymentGatewayLogs)
        .set({
          webhookPayload: JSON.stringify({
            ...meta,
            ledgerSynced: true,
            voucherId: voucherRes?.voucher?.id ?? null,
            voucherNumber: settledVoucherNumber,
            reconciledAt: new Date().toISOString(),
          }),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(paymentGatewayLogs.id, lockedLog.id),
            eq(paymentGatewayLogs.schoolId, school.id),
          ),
        );

      await logFeeAuditEvent(tx, {
        schoolId: school.id,
        action: "RECONCILE_GATEWAY_PAYMENT",
        entityType: "PAYMENT_GATEWAY_LOG",
        entityId: lockedLog.id,
        newData: {
          voucherNumber: settledVoucherNumber,
          gateway: lockedLog.gateway,
          totalAmount: totalAmount.toFixed(2),
          netAmount: netAmount.toFixed(2),
          feeAmount: feeAmount.toFixed(2),
          bankAccountId: primaryBankId,
        },
        reason: `Settled online payment ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId} via voucher ${settledVoucherNumber || "N/A"}`,
        performedById: ctx.userId,
      });
    });

    await invalidateFinanceOnPayment(school.id, invoiceIdsToInvalidate);
    safeRevalidateFinancePaths();

    return {
      success: true,
      message: `Payment #${preLog.gatewayPaymentId || preLog.gatewayOrderId} reconciled to general ledger (${settledVoucherNumber || "Voucher Posted"}).`,
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

/**
 * Reverses an online payment (whether settled automatically via verify/webhook or manually via reconcileOnlinePayment).
 * Issues a gateway refund on Razorpay when `gatewayPaymentId` is present, restores student invoices & feePayments,
 * reverses the ledger voucher & bank balance, and marks the gateway log REFUNDED.
 */
export async function reverseOnlinePayment(logId: string, reason: string) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
    const school = await requireSchool(ctx);

    if (!reason || reason.trim().length < 5) {
      return { success: false, message: "A detailed reason for reversal is required (min 5 characters)." };
    }

    const log = await withTenant(school.id, (tx) =>
      tx.query.paymentGatewayLogs.findFirst({
        where: and(
          eq(paymentGatewayLogs.id, logId),
          eq(paymentGatewayLogs.schoolId, school.id),
        ),
      }),
    );

    if (!log) return { success: false, message: "Gateway log not found." };
    if (log.status !== "PAID") {
      return { success: false, message: `Cannot reverse payment in ${log.status} status.` };
    }

    const totalAmount = parseFloat(log.amount);
    const meta = parseGatewayMetadata(log.webhookPayload);

    // Determine whether existing manual reconcile split fee vs net settlement
    const feeAmount =
      meta.voucherId && !meta.lastSettlementChannel ? parseFloat(log.feeAmount || "0") : 0;
    const netAmount = Math.max(0, totalAmount - feeAmount);

    // Step 1: Sync/trigger refund on Razorpay gateway BEFORE DB mutation so ledger never drifts
    let gatewayRefundId: string | null = null;
    if (log.gatewayPaymentId && log.gatewayPaymentId.startsWith("pay_")) {
      const gwPayment = await fetchGatewayPayment(log.gatewayPaymentId).catch(() => null);
      if (gwPayment?.refund_status === "full" || gwPayment?.status === "refunded") {
        gatewayRefundId = meta.lastRefundId || "already-refunded-on-gateway";
      } else {
        const gwRefund = await refundGatewayPayment(
          log.gatewayPaymentId,
          Math.round(totalAmount * 100),
        );
        gatewayRefundId = gwRefund.id;
      }
    }

    const invoiceIdsToInvalidate: string[] = [];

    await withTenant(school.id, async (tx) => {
      await assertAcademicYearNotLocked(school.id, new Date(), tx);

      const [lockedLog] = await tx
        .select()
        .from(paymentGatewayLogs)
        .where(
          and(
            eq(paymentGatewayLogs.id, logId),
            eq(paymentGatewayLogs.schoolId, school.id),
            eq(paymentGatewayLogs.status, "PAID"),
          ),
        )
        .for("update");

      if (!lockedLog) {
        throw new Error("Gateway log is not in PAID status or not found.");
      }

      const linkedPayments = lockedLog.gatewayPaymentId
        ? await findExistingPaymentsForGatewayTx(
          school.id,
          lockedLog.gatewayPaymentId,
          tx,
        )
        : [];

      const candidateSourceIds = Array.from(
        new Set([
          lockedLog.id,
          ...linkedPayments.map((p: any) => p.id).filter(Boolean),
          ...(Array.isArray(meta.paymentIds) ? meta.paymentIds : []),
        ]),
      );

      const existingTx = await tx.query.accountLedgerTransactions.findMany({
        where: and(
          eq(accountLedgerTransactions.schoolId, school.id),
          inArray(accountLedgerTransactions.sourceId, candidateSourceIds),
        ),
      });

      if (!existingTx || existingTx.length === 0) {
        throw new Error("No reconciled ledger entries found for this payment.");
      }

      const bankAccountId: string | null = existingTx[0]?.bankAccountId || null;

      if (bankAccountId) {
        await tx
          .update(bankAccounts)
          .set({
            currentBalance: sql`${bankAccounts.currentBalance} - ${netAmount.toFixed(2)}`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(bankAccounts.id, bankAccountId),
              eq(bankAccounts.schoolId, school.id),
            ),
          );
      }

      // Mark linked feePayments cancelled/reversed and restore exact paid invoices
      if (linkedPayments.length > 0) {
        for (const pmt of linkedPayments) {
          const pmtAmt = parseFloat(pmt.amountPaid || "0");
          if (pmt.feeInvoiceId) {
            invoiceIdsToInvalidate.push(pmt.feeInvoiceId);
            const invoice = await tx.query.feeInvoices.findFirst({
              where: and(
                eq(feeInvoices.id, pmt.feeInvoiceId),
                eq(feeInvoices.schoolId, school.id),
              ),
            });
            if (invoice) {
              const revertedPaid = Math.max(0, parseFloat(invoice.paidAmount) - pmtAmt);
              const revertedBalance = Math.min(
                parseFloat(invoice.netAmount),
                parseFloat(invoice.balanceAmount) + pmtAmt,
              );
              await tx
                .update(feeInvoices)
                .set({
                  paidAmount: revertedPaid.toFixed(2),
                  balanceAmount: revertedBalance.toFixed(2),
                  status: revertedBalance >= parseFloat(invoice.netAmount) ? "PENDING" : "PARTIAL",
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(feeInvoices.id, invoice.id),
                    eq(feeInvoices.schoolId, school.id),
                  ),
                );
            }
          }

          await tx
            .update(feePayments)
            .set({
              status: "REVERSED",
              isCancelled: true,
              cancelledAt: new Date(),
              cancelledById: ctx.userId,
              cancellationReason: reason.trim(),
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(feePayments.id, pmt.id),
                eq(feePayments.schoolId, school.id),
              ),
            );
        }
      } else if (lockedLog.feeInvoiceId) {
        invoiceIdsToInvalidate.push(lockedLog.feeInvoiceId);
        const invoice = await tx.query.feeInvoices.findFirst({
          where: and(
            eq(feeInvoices.id, lockedLog.feeInvoiceId),
            eq(feeInvoices.schoolId, school.id),
          ),
        });
        if (invoice) {
          const revertedPaid = Math.max(0, parseFloat(invoice.paidAmount) - totalAmount);
          const revertedBalance = Math.min(
            parseFloat(invoice.netAmount),
            parseFloat(invoice.balanceAmount) + totalAmount,
          );
          await tx
            .update(feeInvoices)
            .set({
              paidAmount: revertedPaid.toFixed(2),
              balanceAmount: revertedBalance.toFixed(2),
              status: revertedBalance >= parseFloat(invoice.netAmount) ? "PENDING" : "PARTIAL",
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(feeInvoices.id, invoice.id),
                eq(feeInvoices.schoolId, school.id),
              ),
            );
        }
      }

      const bankChartAccountId = bankAccountId
        ? await getBankAccountChartAccountId(school.id, bankAccountId, tx)
        : await getCashMainChartAccountId(school.id, tx);
      const studentReceivableAccountId = await getStudentReceivableChartAccountId(school.id, tx);

      const reversalLines: Array<{
        accountId: string;
        debitAmount?: string;
        creditAmount?: string;
        particulars: string;
      }> = [];

      if (feeAmount > 0 && netAmount > 0) {
        const gatewayFeesExpenseAccountId = await getGatewayFeesExpenseChartAccountId(school.id, tx);
        reversalLines.push(
          {
            accountId: studentReceivableAccountId,
            debitAmount: totalAmount.toFixed(2),
            particulars: `Reversal Receivable Restore (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId}`,
          },
          {
            accountId: bankChartAccountId,
            creditAmount: netAmount.toFixed(2),
            particulars: `Reversal of Gateway Net Settlement (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId}`,
          },
          {
            accountId: gatewayFeesExpenseAccountId,
            creditAmount: feeAmount.toFixed(2),
            particulars: `Reversal of Gateway Processing Fee (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId}`,
          },
        );
      } else {
        reversalLines.push(
          {
            accountId: studentReceivableAccountId,
            debitAmount: totalAmount.toFixed(2),
            particulars: `Reversal Receivable Restore (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId}`,
          },
          {
            accountId: bankChartAccountId,
            creditAmount: totalAmount.toFixed(2),
            particulars: `Reversal of Gateway Settlement (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId}`,
          },
        );
      }

      const revVoucher = await postSystemVoucher({
        schoolId: school.id,
        voucherType: "PAYMENT",
        voucherDate: new Date(),
        narration: `Reversal of Online Gateway Settlement (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}. Reason: ${reason.trim()}`,
        partyType: linkedPayments[0]?.studentId ? "STUDENT" : null,
        partyId: linkedPayments[0]?.studentId ?? null,
        sourceType: "ADJUSTMENT",
        sourceId: lockedLog.id,
        bankAccountId,
        actorUserId: ctx.userId,
        lines: reversalLines,
        tx,
      });

      const refundIds = Array.isArray(meta.refundSyncedIds) ? [...meta.refundSyncedIds] : [];
      if (gatewayRefundId && !refundIds.includes(gatewayRefundId)) {
        refundIds.push(gatewayRefundId);
      }

      await tx
        .update(paymentGatewayLogs)
        .set({
          status: "REFUNDED",
          webhookPayload: JSON.stringify({
            ...meta,
            lastEvent: "reversed",
            lastRefundId: gatewayRefundId,
            reversalVoucherNumber: revVoucher?.voucher?.voucherNumber ?? null,
            refundSyncedIds: refundIds,
          }),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(paymentGatewayLogs.id, lockedLog.id),
            eq(paymentGatewayLogs.schoolId, school.id),
          ),
        );

      await logFeeAuditEvent(tx, {
        schoolId: school.id,
        action: "REVERSE_GATEWAY_PAYMENT",
        entityType: "PAYMENT_GATEWAY_LOG",
        entityId: lockedLog.id,
        previousData: { status: lockedLog.status },
        newData: {
          status: "REFUNDED",
          revVoucherNumber: revVoucher?.voucher?.voucherNumber ?? null,
          gatewayRefundId,
          reason: reason.trim(),
        },
        reason: `Reversed online payment ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}: ${reason.trim()}`,
        performedById: ctx.userId,
      });
    });

    await invalidateFinanceOnPayment(school.id, invoiceIdsToInvalidate);
    safeRevalidateFinancePaths();

    return {
      success: true,
      message: gatewayRefundId
        ? `Payment #${log.gatewayPaymentId} reversed & refunded via Razorpay (${gatewayRefundId}).`
        : `Payment #${log.gatewayPaymentId || log.gatewayOrderId} successfully reversed in ERP ledger.`,
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}
