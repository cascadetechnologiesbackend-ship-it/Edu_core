/**
 * Pure client-safe academics & bell-schedule helpers.
 * Extracted from backend/src/lib/examBoardBlueprints.ts (73 KB) so client components
 * never pull server/blueprint tables into the Next.js browser bundle.
 */

export type ClassGroup =
  | "NURSERY_UKG"
  | "CLASS_1_5"
  | "CLASS_6_8"
  | "CLASS_9_10"
  | "CLASS_11_12";

export type BellDayPattern = "WEEKDAY" | "SATURDAY";

export type BellScheduleProfile =
  | "STANDARD_DAY"
  | "EXTENDED_DAY"
  | "MORNING_SHIFT"
  | "AFTERNOON_SHIFT";

export type BellPeriodType =
  | "REGULAR"
  | "ASSEMBLY"
  | "BREAK"
  | "LUNCH"
  | "LAB"
  | "PT"
  | "LIBRARY"
  | "FREE"
  | "ZERO_PERIOD"
  | "SNACK_BREAK"
  | "REMEDIAL"
  | "PREP"
  | "ACTIVITY"
  | "EVENING_GAMES";

export interface BellSchedulePresetSlot {
  periodNumber: number;
  name: string;
  startTime: string;
  endTime: string;
  periodType: BellPeriodType;
}

export const NON_INSTRUCTIONAL_BELL_TYPES = new Set<BellPeriodType>([
  "ASSEMBLY",
  "BREAK",
  "LUNCH",
  "SNACK_BREAK",
]);

export function mapGradeLevelToClassGroup(gradeLevel: string): ClassGroup {
  const norm = (gradeLevel || "").toUpperCase().trim().replace(/[-\s]+/g, "_");
  if (
    norm === "NURSERY" ||
    norm === "LKG" ||
    norm === "UKG" ||
    norm.includes("NURS") ||
    norm.includes("PRE_PRI")
  ) {
    return "NURSERY_UKG";
  }
  const match = norm.match(/\d+/);
  if (match) {
    const classNum = parseInt(match[0], 10);
    if (classNum >= 1 && classNum <= 5) return "CLASS_1_5";
    if (classNum >= 6 && classNum <= 8) return "CLASS_6_8";
    if (classNum === 9 || classNum === 10) return "CLASS_9_10";
    if (classNum === 11 || classNum === 12) return "CLASS_11_12";
  }
  if (norm.includes("SEC") || norm.includes("HIGH")) return "CLASS_9_10";
  if (norm.includes("MID")) return "CLASS_6_8";
  if (norm.includes("PRI")) return "CLASS_1_5";
  return "CLASS_1_5";
}

export function formatTime12h(hhmm: string | null | undefined): string {
  if (!hhmm) return "—";
  const parts = String(hhmm).slice(0, 5).split(":");
  const h = Number(parts[0]);
  const m = Number(parts[1] ?? 0);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return String(hhmm);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

export function hhmmToMinutes(hhmm: string): number {
  const [h = 0, m = 0] = String(hhmm).slice(0, 5).split(":").map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function minutesToHHMM(mins: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(mins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function computeBellCascadeSlots<
  T extends BellSchedulePresetSlot & { id?: string },
>(params: {
  periods: T[];
  editingId?: string | null;
  updated: BellSchedulePresetSlot;
  autoShiftSubsequent: boolean;
}):
  | {
      ok: true;
      slots: Array<BellSchedulePresetSlot & { id?: string }>;
      shiftedCount: number;
      deltaMinutes: number;
      newDispersal: string;
    }
  | { ok: false; error: string } {
  const sorted = [...params.periods].sort(
    (a, b) => a.periodNumber - b.periodNumber,
  );
  const startM = hhmmToMinutes(params.updated.startTime);
  const endM = hhmmToMinutes(params.updated.endTime);

  if (endM <= startM) {
    return { ok: false, error: "End time must be after start time." };
  }
  if (endM > 23 * 60 + 59) {
    return { ok: false, error: "Period end time cannot exceed 11:59 PM." };
  }

  const targetIdx = params.editingId
    ? sorted.findIndex((p) => p.id === params.editingId)
    : sorted.findIndex((p) => p.periodNumber === params.updated.periodNumber);
  const target = targetIdx >= 0 ? sorted[targetIdx] : undefined;

  const earlierPeriods =
    targetIdx >= 0
      ? sorted.slice(0, targetIdx)
      : sorted.filter((p) => p.periodNumber < params.updated.periodNumber);
  const laterPeriods =
    targetIdx >= 0
      ? sorted.slice(targetIdx + 1)
      : sorted.filter((p) => p.periodNumber > params.updated.periodNumber);

  for (const p of earlierPeriods) {
    const pS = hhmmToMinutes(p.startTime);
    const pE = hhmmToMinutes(p.endTime);
    if (startM < pE && pS < endM) {
      return {
        ok: false,
        error: `Overlaps with earlier period "${p.name}" (${formatTime12h(p.startTime)}–${formatTime12h(p.endTime)}).`,
      };
    }
  }

  const deltaMinutes = target ? endM - hhmmToMinutes(target.endTime) : 0;
  const resultSlots: Array<BellSchedulePresetSlot & { id?: string }> = [];

  for (const p of earlierPeriods) {
    resultSlots.push({ ...p });
  }
  resultSlots.push({
    ...(target?.id ? { id: target.id } : {}),
    ...params.updated,
  });

  let shiftedCount = 0;
  for (const p of laterPeriods) {
    const pS = hhmmToMinutes(p.startTime);
    const pE = hhmmToMinutes(p.endTime);

    if (params.autoShiftSubsequent && deltaMinutes !== 0) {
      const ns = pS + deltaMinutes;
      const ne = pE + deltaMinutes;
      if (ne > 23 * 60 + 59) {
        return {
          ok: false,
          error: `Shifting by +${deltaMinutes}m pushes "${p.name}" past 11:59 PM.`,
        };
      }
      if (ns < 0) {
        return {
          ok: false,
          error: `Shifting "${p.name}" pushes it before 12:00 AM.`,
        };
      }
      if (ns < endM) {
        return {
          ok: false,
          error: `Overlaps with "${p.name}" (${formatTime12h(minutesToHHMM(ns))}–${formatTime12h(minutesToHHMM(ne))}).`,
        };
      }
      shiftedCount += 1;
      resultSlots.push({
        ...p,
        startTime: minutesToHHMM(ns),
        endTime: minutesToHHMM(ne),
      });
    } else {
      if (startM < pE && pS < endM) {
        return {
          ok: false,
          error: `Overlaps with "${p.name}" (${formatTime12h(p.startTime)}–${formatTime12h(p.endTime)}).`,
        };
      }
      resultSlots.push({ ...p });
    }
  }

  const last = resultSlots[resultSlots.length - 1];
  return {
    ok: true,
    slots: resultSlots,
    shiftedCount,
    deltaMinutes,
    newDispersal: last ? last.endTime : params.updated.endTime,
  };
}

export function computeRetimeByPeriodType<
  T extends BellSchedulePresetSlot & { id?: string },
>(
  periods: T[],
  targetPeriodType: BellPeriodType | "ALL_INSTRUCTIONAL",
  targetMinutes: number,
):
  | {
      ok: true;
      slots: Array<BellSchedulePresetSlot & { id?: string }>;
      updatedCount: number;
      instructionalCount: number;
      newDispersal: string;
    }
  | { ok: false; error: string } {
  if (!Number.isFinite(targetMinutes) || targetMinutes < 5 || targetMinutes > 180) {
    return {
      ok: false,
      error: "Period length must be between 5 and 180 minutes.",
    };
  }
  const sorted = [...periods].sort(
    (a, b) => a.periodNumber - b.periodNumber,
  );
  if (sorted.length === 0) {
    return { ok: false, error: "No periods to re-time." };
  }

  let cursor = hhmmToMinutes(sorted[0]!.startTime);
  let updatedCount = 0;
  let instructionalCount = 0;
  const slots: Array<BellSchedulePresetSlot & { id?: string }> = [];

  for (const p of sorted) {
    const isBreak = NON_INSTRUCTIONAL_BELL_TYPES.has(p.periodType);
    const shouldResize =
      targetPeriodType === "ALL_INSTRUCTIONAL"
        ? !isBreak
        : p.periodType === targetPeriodType;

    const dur = shouldResize
      ? Math.round(targetMinutes)
      : Math.max(5, hhmmToMinutes(p.endTime) - hhmmToMinutes(p.startTime));

    if (cursor + dur > 23 * 60 + 59) {
      return {
        ok: false,
        error: `Re-timing to ${targetMinutes}m pushes "${p.name}" past 11:59 PM.`,
      };
    }

    if (shouldResize) updatedCount += 1;
    if (!isBreak) instructionalCount += 1;
    slots.push({
      ...p,
      startTime: minutesToHHMM(cursor),
      endTime: minutesToHHMM(cursor + dur),
    });
    cursor += dur;
  }

  const last = slots[slots.length - 1];
  return {
    ok: true,
    slots,
    updatedCount,
    instructionalCount,
    newDispersal: last ? last.endTime : "—",
  };
}

export function computeRetimeSlots<
  T extends BellSchedulePresetSlot & { id?: string },
>(periods: T[], targetInstructionalMinutes: number) {
  return computeRetimeByPeriodType(
    periods,
    "ALL_INSTRUCTIONAL",
    targetInstructionalMinutes,
  );
}

export const SUBJECT_COLOR_PALETTE = [
  {
    key: "blue",
    card: "bg-[#007AFF]/[0.08] border-[#007AFF]/25 hover:border-[#007AFF]/50 dark:bg-[#0A84FF]/[0.14] dark:border-[#0A84FF]/30 dark:hover:border-[#0A84FF]/60",
    accent: "bg-[#007AFF] dark:bg-[#0A84FF]",
    title: "text-[#0056B3] dark:text-[#64B5FF]",
    badge: "bg-[#007AFF]/12 text-[#0056B3] dark:bg-[#0A84FF]/20 dark:text-[#64B5FF]",
  },
  {
    key: "indigo",
    card: "bg-[#5856D6]/[0.08] border-[#5856D6]/25 hover:border-[#5856D6]/50 dark:bg-[#5E5CE6]/[0.15] dark:border-[#5E5CE6]/30 dark:hover:border-[#5E5CE6]/60",
    accent: "bg-[#5856D6] dark:bg-[#5E5CE6]",
    title: "text-[#3634A3] dark:text-[#A5A3FF]",
    badge: "bg-[#5856D6]/12 text-[#3634A3] dark:bg-[#5E5CE6]/20 dark:text-[#A5A3FF]",
  },
  {
    key: "teal",
    card: "bg-[#00A3C4]/[0.08] border-[#00A3C4]/25 hover:border-[#00A3C4]/50 dark:bg-[#5AC8FA]/[0.14] dark:border-[#5AC8FA]/30 dark:hover:border-[#5AC8FA]/60",
    accent: "bg-[#00A3C4] dark:bg-[#5AC8FA]",
    title: "text-[#006B80] dark:text-[#70D7FF]",
    badge: "bg-[#00A3C4]/12 text-[#006B80] dark:bg-[#5AC8FA]/20 dark:text-[#70D7FF]",
  },
  {
    key: "emerald",
    card: "bg-[#248A3D]/[0.08] border-[#248A3D]/25 hover:border-[#248A3D]/50 dark:bg-[#30D158]/[0.14] dark:border-[#30D158]/30 dark:hover:border-[#30D158]/60",
    accent: "bg-[#34C759] dark:bg-[#30D158]",
    title: "text-[#1B6A2E] dark:text-[#5EE07E]",
    badge: "bg-[#34C759]/15 text-[#1B6A2E] dark:bg-[#30D158]/20 dark:text-[#5EE07E]",
  },
  {
    key: "amber",
    card: "bg-[#B45309]/[0.08] border-[#B45309]/25 hover:border-[#B45309]/50 dark:bg-[#FFD60A]/[0.13] dark:border-[#FFD60A]/30 dark:hover:border-[#FFD60A]/60",
    accent: "bg-[#D97706] dark:bg-[#FFD60A]",
    title: "text-[#785A00] dark:text-[#FFE047]",
    badge: "bg-[#FFCC00]/20 text-[#785A00] dark:bg-[#FFD60A]/20 dark:text-[#FFE047]",
  },
  {
    key: "orange",
    card: "bg-[#FF9500]/[0.09] border-[#FF9500]/25 hover:border-[#FF9500]/50 dark:bg-[#FF9F0A]/[0.14] dark:border-[#FF9F0A]/30 dark:hover:border-[#FF9F0A]/60",
    accent: "bg-[#FF9500] dark:bg-[#FF9F0A]",
    title: "text-[#9E4400] dark:text-[#FFB340]",
    badge: "bg-[#FF9500]/15 text-[#9E4400] dark:bg-[#FF9F0A]/20 dark:text-[#FFB340]",
  },
  {
    key: "purple",
    card: "bg-[#AF52DE]/[0.08] border-[#AF52DE]/25 hover:border-[#AF52DE]/50 dark:bg-[#BF5AF2]/[0.14] dark:border-[#BF5AF2]/30 dark:hover:border-[#BF5AF2]/60",
    accent: "bg-[#AF52DE] dark:bg-[#BF5AF2]",
    title: "text-[#7828A3] dark:text-[#D88BFF]",
    badge: "bg-[#AF52DE]/12 text-[#7828A3] dark:bg-[#BF5AF2]/20 dark:text-[#D88BFF]",
  },
  {
    key: "pink",
    card: "bg-[#FF2D55]/[0.08] border-[#FF2D55]/25 hover:border-[#FF2D55]/50 dark:bg-[#FF375F]/[0.14] dark:border-[#FF375F]/30 dark:hover:border-[#FF375F]/60",
    accent: "bg-[#FF2D55] dark:bg-[#FF375F]",
    title: "text-[#B80D32] dark:text-[#FF708D]",
    badge: "bg-[#FF2D55]/12 text-[#B80D32] dark:bg-[#FF375F]/20 dark:text-[#FF708D]",
  },
  {
    key: "mint",
    card: "bg-[#00875A]/[0.08] border-[#00875A]/25 hover:border-[#00875A]/50 dark:bg-[#63E6BE]/[0.13] dark:border-[#63E6BE]/30 dark:hover:border-[#63E6BE]/60",
    accent: "bg-[#00875A] dark:bg-[#63E6BE]",
    title: "text-[#006644] dark:text-[#7EF0CE]",
    badge: "bg-[#00875A]/12 text-[#006644] dark:bg-[#63E6BE]/20 dark:text-[#7EF0CE]",
  },
  {
    key: "cyan",
    card: "bg-[#32ADE6]/[0.09] border-[#32ADE6]/25 hover:border-[#32ADE6]/50 dark:bg-[#64D2FF]/[0.13] dark:border-[#64D2FF]/30 dark:hover:border-[#64D2FF]/60",
    accent: "bg-[#0071A4] dark:bg-[#64D2FF]",
    title: "text-[#00557D] dark:text-[#8CE0FF]",
    badge: "bg-[#32ADE6]/15 text-[#00557D] dark:bg-[#64D2FF]/20 dark:text-[#8CE0FF]",
  },
] as const;

export function getSubjectColorToken(subjectKey?: string | null) {
  const raw = (subjectKey || "").trim();
  if (!raw) return SUBJECT_COLOR_PALETTE[0];
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return SUBJECT_COLOR_PALETTE[Math.abs(hash) % SUBJECT_COLOR_PALETTE.length]!;
}
