"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  requestFeeConcession,
  decideFeeConcession,
} from "@schoolmitra/backend/lib/feeHardeningService";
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
