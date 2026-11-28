"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  executeBoardSwitch,
  previewBoardSwitch,
} from "@schoolmitra/backend/lib/boardProfileService";
import { boardSwitchInputSchema } from "@schoolmitra/validators";

export async function previewBoardSwitchAction(input: {
  targetAcademicYearId: string;
  targetBoard: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = boardSwitchInputSchema.parse(input);
    const diff = await previewBoardSwitch(
      school.id,
      parsed.targetAcademicYearId,
      parsed.targetBoard,
    );
    return { success: true as const, diff };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to preview board switch",
    };
  }
}

export async function executeBoardSwitchAction(input: {
  targetAcademicYearId: string;
  targetBoard: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);
    const parsed = boardSwitchInputSchema.parse(input);
    const scheduled = await executeBoardSwitch(
      school.id,
      parsed.targetAcademicYearId,
      parsed.targetBoard,
      {
        userId: ctx.userId,
        email: ctx.email || "principal@schoolmitra.internal",
        role: ctx.role,
      },
    );
    revalidatePath("/settings/board-switch");
    return { success: true as const, scheduled };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to schedule board switch",
    };
  }
}
