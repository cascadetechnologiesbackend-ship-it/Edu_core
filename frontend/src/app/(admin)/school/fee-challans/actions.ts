"use server";

import { db, withTenant } from "@/db";
import { feeChallans, feeInvoices, feePayments, accountLedgerTransactions, bankAccounts } from "@/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { logFeeAuditEvent } from "@/lib/auditLogger";
import crypto from "crypto";
import {
  assertAcademicYearNotLocked,
  getBankAccountChartAccountId,
  getCashMainChartAccountId,
  getStudentReceivableChartAccountId,
} from "@schoolmitra/backend/lib/chartOfAccountsEngine";
import { postSystemVoucher } from "@schoolmitra/backend/lib/voucherPostingService";

export async function generateChallan(formData: FormData) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);

    const invoiceId = formData.get("invoiceId") as string;
    const dueDateStr = formData.get("dueDate") as string;

    if (!invoiceId || !dueDateStr) {
      return { success: false, message: "Invoice and Due Date are required" };
    }

    const genRes = await withTenant(school.id, async (tx) => {
      const invoice = await tx.query.feeInvoices.findFirst({
        where: and(eq(feeInvoices.id, invoiceId), eq(feeInvoices.schoolId, school.id)),
      });

      if (!invoice) return { success: false as const, message: "Invoice not found" };
      if (["PAID", "CANCELLED", "WAIVED"].includes(invoice.status) || parseFloat(invoice.balanceAmount || "0") <= 0) {
        return { success: false as const, message: "Cannot generate challan for a paid, cancelled, or zero-balance invoice." };
      }

      const challanNumber = `CHL-${new Date().getFullYear()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

      await tx.insert(feeChallans).values({
        schoolId: school.id,
        challanNumber,
        studentId: invoice.studentId,
        feeInvoiceId: invoice.id,
        amount: invoice.balanceAmount,
        dueDate: new Date(dueDateStr),
        status: "GENERATED",
      });

      return { success: true as const, challanNumber };
    });

    if (!genRes.success) return genRes;

    revalidatePath("/school/fee-challans");
    return { success: true, message: `Challan #${genRes.challanNumber} generated!` };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function clearChallan(formData: FormData) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);

    const challanId = formData.get("challanId") as string;
    const referenceNumber = (formData.get("referenceNumber") as string)?.trim() || null;

    const receiptNumber = `REC-CHL-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    const clearRes = await withTenant(school.id, async (tx) => {
      const challan = await tx.query.feeChallans.findFirst({
        where: and(eq(feeChallans.id, challanId), eq(feeChallans.schoolId, school.id)),
        with: {
          invoice: true,
        },
      });

      if (!challan) return { success: false as const, message: "Challan not found" };
      if (challan.status === "CLEARED") return { success: false as const, message: "Challan already cleared" };

      // Enforce fiscal lock invariant (ACC-06) inside tenant RLS context
      await assertAcademicYearNotLocked(school.id, new Date(), tx);

      const invoice = challan.invoice;
      const clearedAmount = parseFloat(challan.amount);

      // 1. Update Challan
      await tx
        .update(feeChallans)
        .set({
          status: "CLEARED",
          clearedAt: new Date(),
          referenceNumber,
          updatedAt: new Date(),
        })
        .where(and(eq(feeChallans.id, challan.id), eq(feeChallans.schoolId, school.id)));

      // 2. Insert Fee Payment
      const [payment] = await tx
        .insert(feePayments)
        .values({
          receiptNumber,
          schoolId: school.id,
          studentId: challan.studentId,
          feeInvoiceId: challan.feeInvoiceId,
          amountPaid: challan.amount,
          paymentMethod: "CASH", // Bank challan
          transactionReference: `Bank Challan #${challan.challanNumber}`,
          paymentDate: new Date(),
          remarks: `Cleared via Bank Challan. Ref: ${referenceNumber || "Direct"}`,
          collectedById: ctx.userId,
        })
        .returning();
      if (!payment) throw new Error("Failed to record payment.");

      // 3. Update Invoice
      if (invoice) {
        const newPaid = parseFloat(invoice.paidAmount) + clearedAmount;
        const newBalance = Math.max(0, parseFloat(invoice.netAmount) - newPaid);
        await tx
          .update(feeInvoices)
          .set({
            paidAmount: newPaid.toFixed(2),
            balanceAmount: newBalance.toFixed(2),
            status: newBalance <= 0 ? "PAID" : "PARTIAL",
            updatedAt: new Date(),
          })
          .where(and(eq(feeInvoices.id, invoice.id), eq(feeInvoices.schoolId, school.id)));
      }

      // 4. Update Bank Account Balance
      let primaryBankId: string | null = null;
      let newBalance: string = "0";
      const primaryBank = await tx.query.bankAccounts.findFirst({
        where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
      });

      if (primaryBank) {
        primaryBankId = primaryBank.id;
        const [updatedBank] = await tx
          .update(bankAccounts)
          .set({
            currentBalance: sql`${bankAccounts.currentBalance} + ${clearedAmount.toFixed(2)}`,
            updatedAt: new Date(),
          })
          .where(and(eq(bankAccounts.id, primaryBank.id), eq(bankAccounts.schoolId, school.id)))
          .returning();
        if (updatedBank) newBalance = updatedBank.currentBalance;
      }

      // 5. Post Ledger Credit with Double-Entry Account IDs
      const debitAccountId = primaryBankId
        ? await getBankAccountChartAccountId(school.id, primaryBankId, tx)
        : await getCashMainChartAccountId(school.id, tx);
      const creditAccountId = await getStudentReceivableChartAccountId(school.id, tx);

      await postSystemVoucher({
        schoolId: school.id,
        voucherType: "RECEIPT",
        voucherDate: new Date(),
        narration: `Bank Challan Clearance #${challan.challanNumber}`,
        partyType: "STUDENT",
        partyId: challan.studentId,
        sourceType: "FEE_PAYMENT",
        sourceId: payment.id,
        bankAccountId: primaryBankId,
        actorUserId: ctx.userId,
        lines: [
          {
            accountId: debitAccountId,
            debitAmount: challan.amount,
            particulars: `Challan #${challan.challanNumber}`,
          },
          {
            accountId: creditAccountId,
            creditAmount: challan.amount,
            particulars: `Student Receivable #${challan.challanNumber}`,
          },
        ],
        tx,
      });

      // 6. Fee Audit Log
      await logFeeAuditEvent(tx, {
        schoolId: school.id,
        action: "CLEAR_BANK_CHALLAN",
        entityType: "FEE_CHALLAN",
        entityId: challan.id,
        newData: { receiptNumber, clearedAmount, paymentId: payment.id, bankAccountId: primaryBankId },
        reason: `Bank challan ${challan.challanNumber} cleared and credited to bank account`,
        performedById: ctx.userId,
      });

      return { success: true as const, challanNumber: challan.challanNumber };
    });

    if (!clearRes.success) return clearRes;

    revalidatePath("/school/fee-challans");
    revalidatePath("/school/transactions");
    revalidatePath("/school/accounting/dashboard");
    revalidatePath("/school/accounts/bank-accounts");
    return { success: true, message: `Challan #${clearRes.challanNumber} cleared successfully.` };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}
