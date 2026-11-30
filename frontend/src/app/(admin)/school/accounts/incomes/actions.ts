"use server";

import { withTenant } from "@/db";
import { incomeVouchers, accountLedgerTransactions, bankAccounts } from "@/db/schema";
import { eq, and, sql } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { logFeeAuditEvent } from "@/lib/auditLogger";
import { revalidatePath } from "next/cache";
import {
  assertAcademicYearNotLocked,
  getBankAccountChartAccountId,
  getCashMainChartAccountId,
  getIncomeHeadChartAccountId,
} from "@schoolmitra/backend/lib/chartOfAccountsEngine";
import { postSystemVoucher } from "@schoolmitra/backend/lib/voucherPostingService";
import { invalidateFinanceTags } from "@/lib/financeCache";

export async function createIncomeVoucher(formData: FormData) {
  // vouchers_create: SUPER_ADMIN, SCHOOL_ADMIN, ACCOUNTANT
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const incomeHeadId = (formData.get("incomeHeadId") as string)?.trim();
  const bankAccountId = (formData.get("bankAccountId") as string)?.trim() || null;
  const amountStr = (formData.get("amount") as string)?.trim();
  const paymentMode = (formData.get("paymentMode") as string)?.trim() || "CASH";
  const paymentSource = (formData.get("paymentSource") as string)?.trim() || null;
  const transactionReference = (formData.get("transactionReference") as string)?.trim() || null;
  const remarks = (formData.get("remarks") as string)?.trim() || null;
  const entryDateStr = (formData.get("entryDate") as string)?.trim();

  if (!incomeHeadId || !amountStr) {
    throw new Error("Income Head and Amount are required.");
  }

  const amount = parseFloat(amountStr);
  if (isNaN(amount) || amount <= 0) {
    throw new Error("Amount must be a positive number.");
  }

  const entryDate = entryDateStr ? new Date(entryDateStr) : new Date();

  const randSuffix = Math.floor(1000 + Math.random() * 9000);
  const voucherNumber = `INC-${Date.now().toString().slice(-6)}-${randSuffix}`;

  let createdId = "";

  await withTenant(school.id, async (tx) => {
    // Enforce fiscal lock invariant (ACC-06) inside tenant RLS context
    await assertAcademicYearNotLocked(school.id, entryDate, tx);

    // 1. Create income voucher
    const [voucher] = await tx
      .insert(incomeVouchers)
      .values({
        schoolId: school.id,
        voucherNumber,
        incomeHeadId,
        bankAccountId: bankAccountId || null,
        amount: amount.toFixed(2),
        paymentMode,
        paymentSource,
        transactionReference,
        entryDate,
        remarks,
        createdById: ctx.userId,
      })
      .returning();

    if (!voucher) throw new Error("Failed to create income voucher.");
    createdId = voucher.id;

    // 2. Update bank account balance if bankAccountId is provided
    let newBalance = amount.toFixed(2);
    if (bankAccountId) {
      const [bank] = await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} + ${amount.toFixed(2)}`,
          updatedAt: new Date(),
        })
        .where(and(eq(bankAccounts.id, bankAccountId), eq(bankAccounts.schoolId, school.id)))
        .returning();
      if (bank) {
        newBalance = bank.currentBalance;
      }
    }

    // 3. Post double-entry credit entry to general ledger
    const debitAccountId = bankAccountId
      ? await getBankAccountChartAccountId(school.id, bankAccountId, tx)
      : await getCashMainChartAccountId(school.id, tx);
    const creditAccountId = await getIncomeHeadChartAccountId(school.id, incomeHeadId, tx);

    await postSystemVoucher({
      schoolId: school.id,
      voucherType: "RECEIPT",
      voucherDate: entryDate,
      narration: `Non-fee revenue voucher ${voucherNumber} received from ${paymentSource || "General"} via ${paymentMode}`,
      sourceType: "ADJUSTMENT",
      sourceId: voucher.id,
      bankAccountId: bankAccountId || null,
      actorUserId: ctx.userId,
      lines: [
        {
          accountId: debitAccountId,
          debitAmount: amount.toFixed(2),
          particulars: `Income Receipt ${voucherNumber}`,
        },
        {
          accountId: creditAccountId,
          creditAmount: amount.toFixed(2),
          particulars: `Income Credit ${voucherNumber}`,
        },
      ],
      tx,
    });

    // 4. Uniform fee audit log
    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "CREATE_INCOME_VOUCHER",
      entityType: "INCOME_VOUCHER",
      entityId: voucher.id,
      newData: { voucherNumber, amount: amount.toFixed(2), paymentMode, bankAccountId },
      reason: remarks || `Income voucher ${voucherNumber} recorded`,
      performedById: ctx.userId,
    });
  });

  // Invalidate tenant S2 finance caches for accounts
  await invalidateFinanceTags(school.id, [`fin:accounts:${school.id}`]);

  revalidatePath("/school/accounts/incomes");
  revalidatePath("/school/accounting/dashboard");
  revalidatePath("/school/accounts/bank-accounts");
  return { success: true, id: createdId, voucherNumber };
}
