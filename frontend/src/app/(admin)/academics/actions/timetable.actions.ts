import { trpcMutation, trpcQuery } from "@/lib/apiClient";
import type {
  BellPeriodType,
  BellScheduleProfile,
} from "@/lib/academicsClientHelpers";
import type {
  ScheduleSlot,
  WorkloadFitResult,
  TimetableClash,
} from "@/lib/timetableEngine";

export type TimetableDayOfWeek =
  | "MONDAY"
  | "TUESDAY"
  | "WEDNESDAY"
  | "THURSDAY"
  | "FRIDAY"
  | "SATURDAY";

export interface TimetableBatchConflict {
  dayOfWeek: TimetableDayOfWeek;
  periodNumber: number;
  conflictType: "TEACHER_CONFLICT" | "ROOM_CONFLICT";
  roomId?: string | null | undefined;
  roomNumber?: string | null | undefined;
  teacherId?: string | null | undefined;
  conflictingPeriodId?: string | undefined;
  message: string;
}

export type BellMutationResult = {
  success: boolean;
  syncedTimetableCount?: number;
  errorType?: "TIMETABLE_CONFLICT";
  conflicts?: TimetableBatchConflict[];
  error?: string;
  message?: string;
};

export type SaveTimetablePeriodResult =
  | { success: true }
  | {
      success: false;
      errorType: "TEACHER_CONFLICT" | "ROOM_CONFLICT" | "VALIDATION_ERROR";
      error: string;
      conflictingEntityId?: string | undefined;
      conflictingPeriodId?: string | undefined;
      conflictingDay?: TimetableDayOfWeek | undefined;
      conflictingPeriodNumber?: number | undefined;
    };

export type CopyTimetableResult =
  | { success: true; copiedCount: number; conflictCount: 0 }
  | {
      success: false;
      errorType: "TIMETABLE_CONFLICT";
      copiedCount: 0;
      conflictCount: number;
      conflicts: TimetableBatchConflict[];
      error: string;
    };

export interface TimetablePreviewResult {
  fits: boolean;
  fitReport: WorkloadFitResult;
  slots: ScheduleSlot[];
  clashes: TimetableClash[];
  needsAssignmentReport: Array<{
    subjectId: string;
    subjectName: string;
    unassignedCount: number;
    reason?: string;
  }>;
  unassignedPeriodsCount: number;
}

export interface CommitTimetableResult {
  success: boolean;
  upsertedCount: number;
  deactivatedCount: number;
  preservedOverridesCount: number;
  errorType?: "TIMETABLE_CONFLICT" | undefined;
  conflicts?: TimetableBatchConflict[] | undefined;
  error?: string | undefined;
}

export async function getBellScheduleWithMeta(options?: {
  classId?: string | null;
  dayPattern?: "WEEKDAY" | "SATURDAY";
}) {
  return await trpcQuery<{
    periods: any[];
    source: "CLASS_CUSTOM" | "SCHOOL_DEFAULT";
  }>("timetable.getBellScheduleWithMeta", options);
}

export async function getBellSchedule(options?: {
  classId?: string | null;
  dayPattern?: "WEEKDAY" | "SATURDAY";
}) {
  return await trpcQuery<any[]>("timetable.getBellSchedule", options);
}

export async function saveBellSchedulePeriod(data: {
  id?: string;
  classId?: string | null;
  dayPattern?: "WEEKDAY" | "SATURDAY";
  periodNumber: number;
  name: string;
  startTime: string;
  endTime: string;
  periodType: BellPeriodType;
}) {
  return await trpcMutation<{ success: true }>(
    "timetable.saveBellSchedulePeriod",
    data,
  );
}

export async function saveBellScheduleCascadeAction(data: {
  id?: string;
  classId?: string | null;
  dayPattern?: "WEEKDAY" | "SATURDAY";
  periodNumber: number;
  name: string;
  startTime: string;
  endTime: string;
  periodType: BellPeriodType;
  autoShiftSubsequent: boolean;
  forceSync?: boolean;
}): Promise<BellMutationResult> {
  return await trpcMutation<BellMutationResult>(
    "timetable.saveBellScheduleCascade",
    data,
  );
}

export async function retimeInstructionalPeriodsAction(data: {
  classId: string | null;
  targetClassIds?: string[] | undefined;
  dayPattern: "WEEKDAY" | "SATURDAY";
  periodType?: BellPeriodType | "ALL_INSTRUCTIONAL";
  targetMinutes: number;
  forceSync?: boolean;
}): Promise<BellMutationResult> {
  return await trpcMutation<BellMutationResult>(
    "timetable.retimeInstructionalPeriods",
    data,
  );
}

export async function applyBellScheduleToWingAction(
  sourceClassId: string,
  targetClassIds: string[],
  dayPattern: "WEEKDAY" | "SATURDAY",
  forceSync = false,
): Promise<BellMutationResult> {
  return await trpcMutation<BellMutationResult>(
    "timetable.applyBellScheduleToWing",
    {
      sourceClassId,
      targetClassIds,
      dayPattern,
      forceSync,
    },
  );
}

export async function resetBellScheduleToDefaultAction(
  classId: string | null,
  dayPattern: "WEEKDAY" | "SATURDAY",
  profile: BellScheduleProfile = "STANDARD_DAY",
  forceSync = false,
): Promise<BellMutationResult> {
  return await trpcMutation<BellMutationResult>(
    "timetable.resetBellScheduleToDefault",
    {
      classId,
      dayPattern,
      profile,
      forceSync,
    },
  );
}

export async function cloneWeekdayToSaturdayAction(
  classId: string | null,
  forceSync = false,
): Promise<BellMutationResult> {
  return await trpcMutation<BellMutationResult>(
    "timetable.cloneWeekdayToSaturday",
    { classId, forceSync },
  );
}

export async function deleteBellSchedulePeriod(id: string) {
  return await trpcMutation<{ success: true }>(
    "timetable.deleteBellSchedulePeriod",
    { id },
  );
}

export async function getSectionTimetable(sectionId: string) {
  return await trpcQuery<any[]>("timetable.getSectionTimetable", {
    sectionId,
  });
}

export async function saveTimetablePeriod(data: {
  id?: string | undefined;
  sectionId: string;
  dayOfWeek: TimetableDayOfWeek;
  periodNumber: number;
  startTime: string;
  endTime: string;
  periodType:
    | "REGULAR"
    | "ASSEMBLY"
    | "BREAK"
    | "LUNCH"
    | "LAB"
    | "PT"
    | "LIBRARY"
    | "FREE";
  subjectId?: string | null | undefined;
  teacherId?: string | null | undefined;
  roomId?: string | null | undefined;
  roomNumber?: string | null | undefined;
  isManualOverride?: boolean | undefined;
}): Promise<SaveTimetablePeriodResult> {
  return await trpcMutation<SaveTimetablePeriodResult>(
    "timetable.saveTimetablePeriod",
    data,
  );
}

export async function getSubstitutionsForDate(
  date: string,
  sectionId?: string,
) {
  return await trpcQuery<any[]>("timetable.getSubstitutionsForDate", {
    date,
    ...(sectionId ? { sectionId } : {}),
  });
}

export async function createSubstitution(data: {
  date: string;
  timetablePeriodId: string;
  sectionId: string;
  originalTeacherId: string;
  substituteTeacherId?: string | null;
  subjectId?: string | null;
  reason?: string | null;
}) {
  return await trpcMutation<{ success: true }>(
    "timetable.createSubstitution",
    data,
  );
}

export async function updateSubstitutionStatus(
  id: string,
  status: "PENDING" | "CONFIRMED" | "CANCELLED",
  substituteTeacherId?: string,
) {
  return await trpcMutation<{ success: true }>(
    "timetable.updateSubstitutionStatus",
    {
      id,
      status,
      ...(substituteTeacherId ? { substituteTeacherId } : {}),
    },
  );
}

export async function getPendingSubstitutions() {
  return await trpcQuery<any[]>("timetable.getPendingSubstitutions");
}

export async function getPendingSubstitutionsCount(): Promise<number> {
  return await trpcQuery<number>("timetable.getPendingSubstitutionsCount");
}

export async function deleteTimetablePeriod(id: string) {
  return await trpcMutation<{ success: true }>(
    "timetable.deleteTimetablePeriod",
    { id },
  );
}

export async function saveTimetableSubstitution(
  ...args: Parameters<typeof createSubstitution>
) {
  return createSubstitution(...args);
}

export async function copyMondayToAllDays(
  sectionId: string,
): Promise<CopyTimetableResult> {
  return await trpcMutation<CopyTimetableResult>(
    "timetable.copyMondayToAllDays",
    { sectionId },
  );
}

export async function copyTimetableToSection(
  sourceSectionId: string,
  targetSectionId: string,
): Promise<CopyTimetableResult> {
  return await trpcMutation<CopyTimetableResult>(
    "timetable.copyTimetableToSection",
    { sourceSectionId, targetSectionId },
  );
}

export async function clearSectionTimetable(sectionId: string) {
  return await trpcMutation<{ success: true }>(
    "timetable.clearSectionTimetable",
    { sectionId },
  );
}

export async function generateSectionTimetablePreview(
  sectionId: string,
): Promise<TimetablePreviewResult> {
  return await trpcMutation<TimetablePreviewResult>(
    "timetable.generateSectionTimetablePreview",
    { sectionId },
  );
}

export async function commitSectionTimetable(
  sectionId: string,
  slots: ScheduleSlot[],
): Promise<CommitTimetableResult> {
  return await trpcMutation<CommitTimetableResult>(
    "timetable.commitSectionTimetable",
    { sectionId, slots },
  );
}

export async function getTeacherLeaveStatusForDate(
  dateStr?: string,
): Promise<Record<string, { isOnLeave: boolean; leaveEndDate?: string }>> {
  return await trpcQuery<
    Record<string, { isOnLeave: boolean; leaveEndDate?: string }>
  >(
    "timetable.getTeacherLeaveStatusForDate",
    dateStr ? { dateStr } : undefined,
  );
}
