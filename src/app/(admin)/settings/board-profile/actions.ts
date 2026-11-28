"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  upsertBoardProfile,
  upsertClassBoard,
} from "@schoolmitra/backend/lib/boardProfileService";
import {
  boardProfileInputSchema,
  classBoardInputSchema,
  type BoardProfileInput,
} from "@schoolmitra/validators";
import {
  getStatePack,
  validateBoardOnboardingInput,
} from "@schoolmitra/backend/lib/statePackCatalog";

export async function saveBoardProfileAction(input: BoardProfileInput) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = boardProfileInputSchema.parse(input);
    const settingsObj = (parsed.settings ?? {}) as Record<string, unknown>;
    const stateCode =
      typeof settingsObj.stateCode === "string" ? settingsObj.stateCode : null;
    const onboardingCheck = validateBoardOnboardingInput({
      board: parsed.board,
      udiseCode: parsed.udiseCode ?? null,
      affiliationNumber: parsed.affiliationNumber ?? null,
      stateCode,
    });
    if (!onboardingCheck.valid) {
      return {
        success: false as const,
        error: onboardingCheck.errors.join(" "),
      };
    }

    const enrichedSettings = {
      ...settingsObj,
      ...(onboardingCheck.statePack ? { statePack: onboardingCheck.statePack } : {}),
      languageRuleMode:
        settingsObj.languageRuleMode === "BLOCK" ? "BLOCK" : "WARN",
    };

    await upsertBoardProfile(
      school.id,
      {
        board: parsed.board,
        udiseCode: parsed.udiseCode ?? null,
        affiliationNumber: parsed.affiliationNumber ?? null,
        boardSchoolCode: parsed.boardSchoolCode ?? null,
        examCenterCode: parsed.examCenterCode ?? null,
        indexNumber: parsed.indexNumber ?? null,
        statePortalCode: parsed.statePortalCode ?? null,
        cwsnPortalEnabled: parsed.cwsnPortalEnabled,
        settings: enrichedSettings,
      },
      {
        userId: ctx.userId,
        email: ctx.email || "admin@schoolmitra.internal",
        role: ctx.role,
      },
    );
    revalidatePath("/settings/board-profile");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save board profile",
    };
  }
}

export async function saveClassBoardAction(input: {
  classId: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = classBoardInputSchema.parse(input);
    await upsertClassBoard(school.id, parsed.classId, parsed.board, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    revalidatePath("/settings/board-profile");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save class board",
    };
  }
}
