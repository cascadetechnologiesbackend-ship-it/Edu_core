"use server";

import { withTenant } from "@/db";
import { feeInvoices, feePayments } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { postSystemVoucher } from "@schoolmitra/backend/lib/voucherPostingService";
import {
  getCashMainChartAccountId,
  getStudentReceivableChartAccountId,
} from "@schoolmitra/backend/lib/chartOfAccountsEngine";
import { syncCarryForwardStatusForStudents } from "@schoolmitra/backend/lib/feeCarryForwardService";
import { invalidateFinanceOnPayment } from "@/lib/financeCache";
import { safeRevalidateFinancePaths } from "@/lib/onlinePaymentSettlementService";
import crypto from "crypto";

export async function processManualPayment(formData: FormData) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);

    const invoiceId = formData.get("invoiceId") as string;
    const amountPaidStr = formData.get("amountPaid") as string;
    const paymentMethod = formData.get("paymentMethod") as any;
    const transactionReference = formData.get("transactionReference") as string;
    const remarks = formData.get("remarks") as string;

    const amountPaid = parseFloat(amountPaidStr);

    if (!invoiceId || !Number.isFinite(amountPaid) || amountPaid <= 0 || !paymentMethod) {
      return { success: false, message: "Missing or invalid required fields" };
    }

    const receiptNumber = `REC-${new Date().getFullYear()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    await withTenant(school.id, async (tx) => {
      const invoice = await tx.query.feeInvoices.findFirst({
        where: and(
          eq(feeInvoices.id, invoiceId),
          eq(feeInvoices.schoolId, school.id),
        ),
      });

      if (!invoice) throw new Error("Invoice not found");

      const newPaidAmount = parseFloat(invoice.paidAmount) + amountPaid;
      const newBalanceAmount = Math.max(0, parseFloat(invoice.netAmount) - newPaidAmount);

      let newStatus = invoice.status;
      if (newBalanceAmount <= 0.009) {
        newStatus = "PAID";
      } else if (newPaidAmount > 0) {
        newStatus = "PARTIAL";
      }

      const [payment] = await tx
        .insert(feePayments)
        .values({
          receiptNumber,
          schoolId: invoice.schoolId,
          studentId: invoice.studentId,
          feeInvoiceId: invoice.id,
          amountPaid: amountPaid.toFixed(2),
          paymentMethod,
          transactionReference: transactionReference || null,
          paymentDate: new Date(),
          remarks: remarks || null,
          collectedById: ctx.userId,
        })
        .returning({ id: feePayments.id });

      await tx
        .update(feeInvoices)
        .set({
          paidAmount: newPaidAmount.toFixed(2),
          balanceAmount: newBalanceAmount.toFixed(2),
          status: newStatus,
          updatedAt: new Date(),
        })
        .where(and(eq(feeInvoices.id, invoice.id), eq(feeInvoices.schoolId, school.id)));

      const [cashAcctId, arAcctId] = await Promise.all([
        getCashMainChartAccountId(school.id, tx),
        getStudentReceivableChartAccountId(school.id, tx),
      ]);

      await postSystemVoucher({
        schoolId: school.id,
        voucherType: "RECEIPT",
        voucherDate: new Date(),
        narration: `Fee Receipt #${receiptNumber} (${paymentMethod})`,
        partyType: "STUDENT",
        partyId: invoice.studentId,
        sourceType: "FEE_PAYMENT",
        sourceId: payment?.id || receiptNumber,
        actorUserId: ctx.userId,
        lines: [
          {
            accountId: cashAcctId,
            debitAmount: amountPaid.toFixed(2),
            particulars: `Fee Collection ${receiptNumber}`,
          },
          {
            accountId: arAcctId,
            creditAmount: amountPaid.toFixed(2),
            particulars: `Invoice ${invoice.invoiceNumber}`,
          },
        ],
        tx,
      });

      await syncCarryForwardStatusForStudents(school.id, [invoice.studentId], tx);
    });

    await invalidateFinanceOnPayment(school.id, [invoiceId]);
    safeRevalidateFinancePaths();
    return { success: true, receiptNumber };
  } catch (error: any) {
    console.error("Manual Payment Error:", error);
    return { success: false, message: error.message || "Payment failed" };
  }
}
