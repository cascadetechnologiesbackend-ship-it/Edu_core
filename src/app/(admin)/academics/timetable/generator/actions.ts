"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import {
  saveTimetableConfigSchema,
  publishTimetableRunSchema,
} from "@schoolmitra/validators";
import {
  saveTimetableConfig,
  createTimetableRunRow,
  generateTimetable,
  getTimetableRunStatus,
  getTimetableDraftGrid,
  publishTimetableRun,
} from "@schoolmitra/backend/lib/timetableGenerator";

async function getAdminContext() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
  const access = assertRouteAccess(ctx.role, "/academics/timetable/generator", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    throw new Error("FORBIDDEN: Access denied.");
  }
  const school = await requireSchool(ctx);
  return {
    schoolId: school.id,
    actor: {
      userId: ctx.userId,
      email: ctx.email || "system@schoolmitra.internal",
      role: ctx.role,
    },
  };
}

export async function saveTimetableConfigAction(input: {
  configId?: string;
  academicYearId: string;
  effectiveFrom: string;
  weekdays: Array<"MONDAY" | "TUESDAY" | "WEDNESDAY" | "THURSDAY" | "FRIDAY" | "SATURDAY">;
  constraints: {
    maxPeriodsPerTeacherDay: number;
    maxPeriodsPerTeacherWeek: number;
    maxConsecutiveSameSubject: number;
    labRequiresLabRoom: boolean;
    matchLabCategory: boolean;
    avoidTeacherGaps: boolean;
    avoidFirstLastForHeavySubjects: boolean;
  };
}) {
  try {
    const parsed = saveTimetableConfigSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message || "Invalid config" };
    }
    const { schoolId, actor } = await getAdminContext();
    const cfg = await saveTimetableConfig(schoolId, parsed.data, actor);
    revalidatePath("/academics/timetable/generator");
    return { success: true as const, configId: cfg.id };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save config",
    };
  }
}

export async function runTimetableGenerationAction(configId: string) {
  try {
    const { schoolId } = await getAdminContext();
    const run = await createTimetableRunRow(schoolId, configId);
    const result = await generateTimetable(schoolId, configId, run.id);
    revalidatePath("/academics/timetable/generator");
    return {
      success: true as const,
      runId: result.run?.id || run.id,
      status: result.run?.status || "DRAFT_READY",
      qualityScore: result.output.qualityScore,
      totalRequiredSlots: result.output.totalRequiredSlots,
      totalPlacedSlots: result.output.totalPlacedSlots,
      unplacedConflicts: result.output.unplacedConflicts,
      diagnostics: result.output.diagnostics,
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to run timetable generation",
    };
  }
}

export async function getRunDetailsAction(runId: string) {
  try {
    const { schoolId } = await getAdminContext();
    const [status, grid] = await Promise.all([
      getTimetableRunStatus(schoolId, runId),
      getTimetableDraftGrid(schoolId, runId),
    ]);
    return { success: true as const, status, grid };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to fetch run details",
    };
  }
}

export async function publishTimetableRunAction(runId: string) {
  try {
    const parsed = publishTimetableRunSchema.safeParse({ runId });
    if (!parsed.success) {
      return { success: false as const, error: "Invalid runId" };
    }
    const { schoolId, actor } = await getAdminContext();
    const res = await publishTimetableRun(schoolId, parsed.data.runId, actor);
    revalidatePath("/academics/timetable/generator");
    revalidatePath("/academics");
    return {
      success: true as const,
      sectionsCount: res.sectionsCount,
      slotsPublished: res.slotsPublished,
      effectiveFrom: res.effectiveFrom,
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to publish timetable",
    };
  }
}
