"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  requestFeeConcession,
  decideFeeConcession,
} from "@schoolmitra/backend/lib/feeHardeningService";
import { postRteClaimSettlementVoucher } from "@schoolmitra/backend/lib/erpAccountingPostingService";
import { safeRevalidateFinancePaths } from "@/lib/onlinePaymentSettlementService";
import {
  createConcessionRequestSchema,
  decideConcessionSchema,
  type CreateConcessionRequestInput,
} from "@schoolmitra/validators";

export async function requestConcessionAction(input: CreateConcessionRequestInput) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = createConcessionRequestSchema.parse(input);
    const result = await requestFeeConcession(school.id, parsed, {
      userId: ctx.userId,
      email: ctx.email || "staff@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/concession-approvals");
    return { success: true as const, ...result };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to submit concession request",
    };
  }
}

export async function decideConcessionAction(input: {
  concessionId: string;
  decision: "APPROVED" | "REJECTED";
  decisionNotes?: string;
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);
    const parsed = decideConcessionSchema.parse(input);
    const result = await decideFeeConcession(
      school.id,
      parsed.concessionId,
      parsed.decision,
      parsed.decisionNotes,
      {
        userId: ctx.userId,
        email: ctx.email || "principal@schoolmitra.internal",
        role: ctx.role,
      },
    );
    revalidatePath("/school/concession-approvals");
    return { success: true as const, ...result };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to decide concession",
    };
  }
}

export async function settleRteClaimFromApprovalsAction(input: {
  claimId: string;
  receivedAmount: number;
  bankAccountId?: string | null | undefined;
  referenceNumber?: string | null | undefined;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    const res = await postRteClaimSettlementVoucher(
      school.id,
      {
        claimId: input.claimId,
        receivedAmount: input.receivedAmount,
        bankAccountId: input.bankAccountId || null,
        referenceNumber: input.referenceNumber || null,
      },
      ctx.userId,
    );
    revalidatePath("/school/concession-approvals");
    revalidatePath("/school/accounting/ledgers");
    revalidatePath("/accountant/ledgers");
    revalidatePath("/school/accounting/vouchers");
    revalidatePath("/accountant/vouchers");
    safeRevalidateFinancePaths();
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to record RTE claim settlement",
    };
  }
}
