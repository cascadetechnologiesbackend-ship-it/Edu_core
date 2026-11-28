"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  createInstallmentPlan,
  decideInstallmentPlan,
} from "@schoolmitra/backend/lib/feeHardeningService";
import {
  createInstallmentPlanSchema,
  decideInstallmentPlanSchema,
  type CreateInstallmentPlanInput,
} from "@schoolmitra/validators";

export async function createInstallmentPlanAction(input: CreateInstallmentPlanInput) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = createInstallmentPlanSchema.parse(input);
    const result = await createInstallmentPlan(school.id, parsed, {
      userId: ctx.userId,
      email: ctx.email || "staff@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/installment-plans");
    return { success: true as const, ...result };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to create installment plan",
    };
  }
}

export async function decideInstallmentPlanAction(input: {
  planId: string;
  decision: "APPROVE" | "REJECT";
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);
    const parsed = decideInstallmentPlanSchema.parse(input);
    const result = await decideInstallmentPlan(
      school.id,
      parsed.planId,
      parsed.decision,
      {
        userId: ctx.userId,
        email: ctx.email || "principal@schoolmitra.internal",
        role: ctx.role,
      },
    );
    revalidatePath("/school/installment-plans");
    return { success: true as const, ...result };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to update installment plan",
    };
  }
}
