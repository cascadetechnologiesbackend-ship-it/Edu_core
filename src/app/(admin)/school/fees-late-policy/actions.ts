"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { updateLateFeePolicy } from "@schoolmitra/backend/lib/feeHardeningService";
import type { LateFeePolicyInput } from "@schoolmitra/validators";

export async function updateLateFeePolicyAction(input: LateFeePolicyInput) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    await updateLateFeePolicy(school.id, input, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/school/fees-late-policy");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save policy",
    };
  }
}
