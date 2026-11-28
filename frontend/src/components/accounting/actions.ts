"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  createManualVoucher,
  approveManualVoucher,
  rejectManualVoucher,
  cancelPostedVoucher,
} from "@schoolmitra/backend/lib/voucherPostingService";
import {
  autoMatchBankStatementItems,
  importBankStatementLines,
  manualMatchBankStatementItem,
  parseBankStatementBuffer,
} from "@schoolmitra/backend/lib/bankReconciliationService";
import { executeYearEndClosing } from "@schoolmitra/backend/lib/yearEndClosingService";
import {
  createManualVoucherSchema,
  type CreateManualVoucherInput,
} from "@schoolmitra/validators";

export async function createManualVoucherAction(input: CreateManualVoucherInput) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = createManualVoucherSchema.parse(input);
    const res = await createManualVoucher(
      school.id,
      {
        academicYearId: parsed.academicYearId ?? null,
        voucherType: parsed.voucherType,
        voucherDate: parsed.voucherDate,
        narration: parsed.narration,
        partyType: parsed.partyType ?? null,
        partyId: parsed.partyId ?? null,
        amount: parsed.amount,
        tdsRate: parsed.tdsRate,
        bankAccountId: parsed.bankAccountId ?? null,
        submitForApproval: parsed.submitForApproval,
        attachments: parsed.attachments,
        lines: parsed.lines.map((l) => ({
          accountId: l.accountId,
          debitAmount: l.debitAmount,
          creditAmount: l.creditAmount,
          taxRate: l.taxRate,
          taxAmount: l.taxAmount,
          particulars: l.particulars ?? null,
        })),
      },
      {
        userId: ctx.userId,
        email: ctx.email || "accountant@schoolmitra.internal",
        role: ctx.role,
      },
    );
    revalidatePath("/accountant/vouchers");
    revalidatePath("/school/accounting/vouchers");
    return {
      success: true as const,
      voucherNumber: res.voucher.voucherNumber,
      status: res.voucher.status,
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to create voucher",
    };
  }
}

export async function approveVoucherAction(voucherId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const posted = await approveManualVoucher(school.id, voucherId, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/accountant/vouchers/approvals");
    revalidatePath("/school/accounting/vouchers/approvals");
    return { success: true as const, voucherNumber: posted?.voucherNumber };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to approve voucher",
    };
  }
}

export async function rejectVoucherAction(voucherId: string, reason: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    await rejectManualVoucher(school.id, voucherId, reason, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/accountant/vouchers/approvals");
    revalidatePath("/school/accounting/vouchers/approvals");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to reject voucher",
    };
  }
}

export async function cancelVoucherAction(voucherId: string, reason: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const res = await cancelPostedVoucher(school.id, voucherId, reason, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/accountant/vouchers");
    revalidatePath("/school/accounting/vouchers");
    return {
      success: true as const,
      reversalVoucherNumber: res.reversalVoucher.voucherNumber,
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to cancel voucher",
    };
  }
}

export async function importBankStatementAction(formData: FormData) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    const bankAccountId = String(formData.get("bankAccountId") || "");
    const file = formData.get("file") as File | null;
    if (!bankAccountId || !file) {
      throw new Error("Select a bank account and statement file.");
    }
    const buf = Buffer.from(await file.arrayBuffer());
    const parsed = await parseBankStatementBuffer(buf, file.name);
    const res = await importBankStatementLines(school.id, bankAccountId, parsed);
    revalidatePath("/accountant/bank-reconciliation");
    revalidatePath("/school/accounting/bank-reconciliation");
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to import statement",
    };
  }
}

export async function autoMatchBrsAction(bankAccountId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    const res = await autoMatchBankStatementItems(
      school.id,
      bankAccountId,
      ctx.userId,
    );
    revalidatePath("/accountant/bank-reconciliation");
    revalidatePath("/school/accounting/bank-reconciliation");
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Auto-match failed",
    };
  }
}

export async function manualMatchBrsAction(
  itemId: string,
  ledgerTransactionId: string,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    await manualMatchBankStatementItem(
      school.id,
      itemId,
      ledgerTransactionId,
      ctx.userId,
    );
    revalidatePath("/accountant/bank-reconciliation");
    revalidatePath("/school/accounting/bank-reconciliation");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Manual match failed",
    };
  }
}

export async function executeYearEndClosingAction(input: {
  fiscalPeriodId: string;
  nextPeriodStart: string;
  nextPeriodEnd: string;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);
    const res = await executeYearEndClosing(
      school.id,
      input.fiscalPeriodId,
      input.nextPeriodStart,
      input.nextPeriodEnd,
      {
        userId: ctx.userId,
        email: ctx.email || "principal@schoolmitra.internal",
        role: ctx.role,
      },
    );
    revalidatePath("/accountant/year-end-closing");
    revalidatePath("/school/accounting/year-end-closing");
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Year-end closing failed",
    };
  }
}
