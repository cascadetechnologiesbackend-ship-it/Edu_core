import { trpcMutation, trpcQuery } from "@/lib/apiClient";
import {
  saveTimetableConfigSchema,
  publishTimetableRunSchema,
} from "@schoolmitra/validators";

export async function saveTimetableConfigAction(input: {
  configId?: string;
  academicYearId: string;
  effectiveFrom: string;
  weekdays: Array<
    "MONDAY" | "TUESDAY" | "WEDNESDAY" | "THURSDAY" | "FRIDAY" | "SATURDAY"
  >;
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
      return {
        success: false as const,
        error: parsed.error.issues[0]?.message || "Invalid config",
      };
    }
    const cfg = await trpcMutation<{ id: string }>(
      "timetable.saveConfig",
      parsed.data,
    );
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
    return await trpcMutation<any>("timetable.runGenerationSync", { configId });
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to run timetable generation",
    };
  }
}

export async function getRunDetailsAction(runId: string) {
  try {
    return await trpcQuery<any>("timetable.getRunDetails", { runId });
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to fetch run details",
    };
  }
}

export async function publishTimetableRunAction(runId: string) {
  try {
    const parsed = publishTimetableRunSchema.safeParse({ runId });
    if (!parsed.success) {
      return { success: false as const, error: "Invalid runId" };
    }
    const res = await trpcMutation<{
      sectionsCount: number;
      slotsPublished: number;
      effectiveFrom: string;
    }>("timetable.publishRun", parsed.data);
    return {
      success: true as const,
      sectionsCount: res.sectionsCount,
      slotsPublished: res.slotsPublished,
      effectiveFrom: res.effectiveFrom,
    };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to publish timetable",
    };
  }
}
