import { db, withTenant } from "@schoolmitra/database";
import {
  bellSchedule,
  timetablePeriods,
  timetableSubstitutions,
  timetableGenerationRuns,
  sections,
  rooms,
  classes,
  subjects,
  classSubjects,
  sectionSubjectTeachers,
  academicYears,
  academicCalendarEvents,
  staff,
  leaveRequests,
  schools,
  domainEvents,
} from "@schoolmitra/database/schema";
import {
  eq,
  and,
  ne,
  asc,
  desc,
  isNull,
  isNotNull,
  lte,
  gte,
} from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { decryptData } from "@/lib/encryption";
import {
  AcademicsActor,
  getActiveAcademicYear,
} from "@/lib/academics/academicsAuthHelper";
import { normalizeRoomCode, validateSectionRoom } from "@/lib/roomsService";
import {
  timeStringToMinutes,
  intervalsOverlap,
} from "@/lib/timetableClashEngine";
import { getClientRequestContext } from "@/lib/requestContext";
import {
  getActiveApprovedLeaveStaffMap,
  getTeachingStaffAvailability,
} from "@/lib/hr/teachingStaffService";
import {
  validateWorkloadFit,
  generateDeterministicSchedule,
  checkScheduleClashes,
  type SubjectWorkloadInput,
  type ScheduleSlot,
  type WorkloadFitResult,
  type TimetableClash,
} from "@/lib/academics/scheduleAlgorithm";
import {
  getDefaultBellScheduleSlots,
  isFiveDayBoard,
  mapGradeLevelToClassGroup,
  computeBellCascadeSlots,
  computeRetimeByPeriodType,
  type BellPeriodType,
  type BellScheduleProfile,
  type ClassGroup,
} from "@/lib/examBoardBlueprints";
import { insertTenantAuditLogSafely } from "@/lib/auditLogger";
import { getTimetableDraftGrid } from "@/lib/timetableGenerator";

const ADMIN_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);

function assertAdmin(actor: AcademicsActor) {
  if (!ADMIN_ROLES.has(actor.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }
}

const NON_SCHEDULABLE_BELL_TYPES = new Set([
  "ASSEMBLY",
  "BREAK",
  "LUNCH",
  "SNACK_BREAK",
]);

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

class BellConflictAbortError extends Error {
  conflicts: TimetableBatchConflict[];
  constructor(conflicts: TimetableBatchConflict[], message: string) {
    super(message);
    this.conflicts = conflicts;
  }
}

interface BatchCandidateSlot {
  dayOfWeek: TimetableDayOfWeek;
  periodNumber: number;
  startTime: string;
  endTime: string;
  periodType: string;
  subjectId: string | null;
  teacherId: string | null;
  roomId: string | null;
  roomNumber: string | null;
  canonicalCode: string | null;
}

function slotsTimeOverlap(
  a: { startTime?: string | null; endTime?: string | null; periodNumber: number },
  b: { startTime?: string | null; endTime?: string | null; periodNumber: number },
): boolean {
  if (a.startTime && a.endTime && b.startTime && b.endTime) {
    return intervalsOverlap(
      timeStringToMinutes(a.startTime),
      timeStringToMinutes(a.endTime),
      timeStringToMinutes(b.startTime),
      timeStringToMinutes(b.endTime),
    );
  }
  return a.periodNumber === b.periodNumber;
}

function periodRoomsMatch(
  target: {
    roomId?: string | null | undefined;
    canonicalCode?: string | null | undefined;
    roomNumber?: string | null | undefined;
  },
  other: {
    roomId?: string | null | undefined;
    roomNumber?: string | null | undefined;
  },
): boolean {
  const targetCode =
    target.canonicalCode ??
    (target.roomNumber?.trim() ? normalizeRoomCode(target.roomNumber) : null);
  const otherCode = other.roomNumber?.trim()
    ? normalizeRoomCode(other.roomNumber)
    : null;

  if (target.roomId && other.roomId) return target.roomId === other.roomId;
  if (targetCode && otherCode) return targetCode === otherCode;
  return false;
}

async function resolveTimetableRoom(
  executor: any,
  schoolId: string,
  roomId?: string | null,
  roomNumber?: string | null,
) {
  const trimmedNum = roomNumber?.trim() || null;
  const canonicalCode = trimmedNum ? normalizeRoomCode(trimmedNum) : null;
  const hasRoomsQuery = typeof executor?.query?.rooms?.findFirst === "function";

  if (roomId) {
    const valid = await validateSectionRoom(executor, schoolId, roomId);
    return {
      roomId: valid.id,
      roomNumber: valid.code,
      canonicalCode: normalizeRoomCode(valid.code),
    };
  }

  if (canonicalCode && hasRoomsQuery) {
    const matched = await executor.query.rooms.findFirst({
      where: and(
        eq(rooms.schoolId, schoolId),
        eq(rooms.code, canonicalCode),
        isNull(rooms.deletedAt),
      ),
    });
    if (matched) {
      return {
        roomId: matched.id,
        roomNumber: matched.code,
        canonicalCode: normalizeRoomCode(matched.code),
      };
    }
  }

  return {
    roomId: null,
    roomNumber: trimmedNum,
    canonicalCode,
  };
}

async function fetchActiveSchoolPeriods(
  executor: any,
  schoolId: string,
  academicYearId: string,
): Promise<any[]> {
  if (typeof executor?.query?.timetablePeriods?.findMany === "function") {
    const rows = await executor.query.timetablePeriods.findMany({
      where: and(
        eq(timetablePeriods.schoolId, schoolId),
        eq(timetablePeriods.academicYearId, academicYearId),
        eq(timetablePeriods.isActive, true),
      ),
    });
    return (rows || []).filter(
      (r: any) =>
        r.schoolId === schoolId &&
        (!r.academicYearId || r.academicYearId === academicYearId) &&
        r.isActive !== false,
    );
  }
  return [];
}

function detectBatchTimetableConflicts(
  candidates: BatchCandidateSlot[],
  otherSectionsActivePeriods: any[],
): TimetableBatchConflict[] {
  const conflicts: TimetableBatchConflict[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const slot = candidates[i]!;
    const sameDayExisting = otherSectionsActivePeriods.filter(
      (p: any) => p.dayOfWeek === slot.dayOfWeek,
    );

    if (slot.teacherId) {
      const tConflict = sameDayExisting.find(
        (p: any) => p.teacherId === slot.teacherId && slotsTimeOverlap(slot, p),
      );
      if (tConflict) {
        conflicts.push({
          dayOfWeek: slot.dayOfWeek,
          periodNumber: slot.periodNumber,
          conflictType: "TEACHER_CONFLICT",
          teacherId: slot.teacherId,
          roomId: slot.roomId,
          roomNumber: slot.roomNumber,
          conflictingPeriodId: tConflict.id,
          message: `${slot.dayOfWeek} Period ${slot.periodNumber}: Teacher is already booked in another section (Period ${tConflict.periodNumber}).`,
        });
      }
    }

    if (slot.roomId || slot.canonicalCode) {
      const rConflict = sameDayExisting.find(
        (p: any) => periodRoomsMatch(slot, p) && slotsTimeOverlap(slot, p),
      );
      if (rConflict) {
        const displayRoom = slot.roomNumber || slot.canonicalCode || "Room";
        conflicts.push({
          dayOfWeek: slot.dayOfWeek,
          periodNumber: slot.periodNumber,
          conflictType: "ROOM_CONFLICT",
          roomId: slot.roomId,
          roomNumber: displayRoom,
          conflictingPeriodId: rConflict.id,
          message: `${slot.dayOfWeek} Period ${slot.periodNumber}: Room ${displayRoom} is already booked (Period ${rConflict.periodNumber}).`,
        });
      }
    }

    for (let j = 0; j < i; j++) {
      const prev = candidates[j]!;
      if (prev.dayOfWeek !== slot.dayOfWeek) continue;
      if (!slotsTimeOverlap(slot, prev)) continue;

      if (slot.teacherId && prev.teacherId === slot.teacherId) {
        conflicts.push({
          dayOfWeek: slot.dayOfWeek,
          periodNumber: slot.periodNumber,
          conflictType: "TEACHER_CONFLICT",
          teacherId: slot.teacherId,
          message: `${slot.dayOfWeek} Period ${slot.periodNumber}: Teacher collides with Period ${prev.periodNumber} in the same batch.`,
        });
      }
      if ((slot.roomId || slot.canonicalCode) && periodRoomsMatch(slot, prev)) {
        const displayRoom = slot.roomNumber || slot.canonicalCode || "Room";
        conflicts.push({
          dayOfWeek: slot.dayOfWeek,
          periodNumber: slot.periodNumber,
          conflictType: "ROOM_CONFLICT",
          roomId: slot.roomId,
          roomNumber: displayRoom,
          message: `${slot.dayOfWeek} Period ${slot.periodNumber}: Room ${displayRoom} collides with Period ${prev.periodNumber} in the same batch.`,
        });
      }
    }
  }

  return conflicts;
}

async function getBellScheduleWithMetaInternal(
  exec: any,
  schoolId: string,
  options?: {
    classId?: string | null | undefined;
    dayPattern?: "WEEKDAY" | "SATURDAY" | undefined;
  },
) {
  const dayPattern = options?.dayPattern || "WEEKDAY";
  const classId = options?.classId || null;

  if (classId) {
    const classRows = await exec.query.bellSchedule.findMany({
      where: and(
        eq(bellSchedule.schoolId, schoolId),
        eq(bellSchedule.classId, classId),
        eq(bellSchedule.dayPattern, dayPattern),
        eq(bellSchedule.isActive, true),
      ),
      orderBy: [asc(bellSchedule.periodNumber)],
    });
    if (classRows.length > 0) {
      return { periods: classRows, source: "CLASS_CUSTOM" as const };
    }
  }

  const fallbackRows = await exec.query.bellSchedule.findMany({
    where: and(
      eq(bellSchedule.schoolId, schoolId),
      isNull(bellSchedule.classId),
      eq(bellSchedule.dayPattern, dayPattern),
      eq(bellSchedule.isActive, true),
    ),
    orderBy: [asc(bellSchedule.periodNumber)],
  });

  return { periods: fallbackRows, source: "SCHOOL_DEFAULT" as const };
}

export async function getBellScheduleWithMeta(
  schoolId: string,
  options?: {
    classId?: string | null | undefined;
    dayPattern?: "WEEKDAY" | "SATURDAY" | undefined;
  },
) {
  return await withTenant(schoolId, async (tx) =>
    getBellScheduleWithMetaInternal(tx, schoolId, options),
  );
}

export async function getBellSchedule(
  schoolId: string,
  options?: {
    classId?: string | null | undefined;
    dayPattern?: "WEEKDAY" | "SATURDAY" | undefined;
  },
) {
  const res = await getBellScheduleWithMeta(schoolId, options);
  return res.periods;
}

async function syncTimetablePeriodsWithBellSchedule(
  tx: any,
  params: {
    schoolId: string;
    academicYearId: string;
    classId: string | null;
    dayPattern: "WEEKDAY" | "SATURDAY";
    newBellPeriods: Array<{
      periodNumber: number;
      startTime: string;
      endTime: string;
      periodType: string;
    }>;
    forceSync?: boolean | undefined;
  },
): Promise<number> {
  if (
    typeof tx?.query?.sections?.findMany !== "function" ||
    typeof tx?.query?.timetablePeriods?.findMany !== "function"
  ) {
    return 0;
  }

  const { schoolId, academicYearId, classId, dayPattern, newBellPeriods, forceSync } =
    params;

  const sectionsList = await tx.query.sections.findMany({
    where: and(eq(sections.schoolId, schoolId), eq(sections.isActive, true)),
    columns: { id: true, classId: true },
  });
  if (sectionsList.length === 0) return 0;

  let affectedClassSet: Set<string>;
  if (classId) {
    affectedClassSet = new Set([classId]);
  } else {
    const customRows = await tx.query.bellSchedule.findMany({
      where: and(
        eq(bellSchedule.schoolId, schoolId),
        isNotNull(bellSchedule.classId),
        eq(bellSchedule.dayPattern, dayPattern),
        eq(bellSchedule.isActive, true),
      ),
      columns: { classId: true },
    });
    const customClassIds = new Set(
      customRows.map((r: any) => r.classId).filter(Boolean),
    );
    affectedClassSet = new Set(
      sectionsList
        .map((s: any) => s.classId)
        .filter((cid: string) => cid && !customClassIds.has(cid)),
    );
  }

  const affectedSectionIds = new Set(
    sectionsList
      .filter((s: any) => affectedClassSet.has(s.classId))
      .map((s: any) => s.id),
  );
  if (affectedSectionIds.size === 0) return 0;

  const allSchoolPeriods = await fetchActiveSchoolPeriods(
    tx,
    schoolId,
    academicYearId,
  );
  const targetDays =
    dayPattern === "SATURDAY"
      ? new Set(["SATURDAY"])
      : new Set(["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"]);

  const affectedPeriods = allSchoolPeriods.filter(
    (p: any) => affectedSectionIds.has(p.sectionId) && targetDays.has(p.dayOfWeek),
  );
  if (affectedPeriods.length === 0) return 0;

  const bellByNum = new Map(newBellPeriods.map((b) => [b.periodNumber, b]));
  const candidates: BatchCandidateSlot[] = [];
  const toUpdate: Array<{
    id: string;
    startTime: string;
    endTime: string;
    periodType: string;
  }> = [];

  for (const ap of affectedPeriods) {
    const bell = bellByNum.get(ap.periodNumber);
    if (!bell) continue;
    const newStart = String(bell.startTime).slice(0, 5);
    const newEnd = String(bell.endTime).slice(0, 5);
    const newType = bell.periodType || ap.periodType;
    const oldStart = String(ap.startTime).slice(0, 5);
    const oldEnd = String(ap.endTime).slice(0, 5);

    if (newStart !== oldStart || newEnd !== oldEnd || newType !== ap.periodType) {
      toUpdate.push({
        id: ap.id,
        startTime: newStart,
        endTime: newEnd,
        periodType: newType,
      });
    }

    if (!NON_SCHEDULABLE_BELL_TYPES.has(newType)) {
      candidates.push({
        dayOfWeek: ap.dayOfWeek,
        periodNumber: ap.periodNumber,
        startTime: newStart,
        endTime: newEnd,
        periodType: newType,
        subjectId: ap.subjectId || null,
        teacherId: ap.teacherId || null,
        roomId: ap.roomId || null,
        roomNumber: ap.roomNumber || null,
        canonicalCode: normalizeRoomCode(ap.room?.code || ap.roomNumber || null),
      });
    }
  }

  if (!forceSync && candidates.length > 0) {
    const unaffectedPeriods = allSchoolPeriods.filter(
      (p: any) => !(affectedSectionIds.has(p.sectionId) && targetDays.has(p.dayOfWeek)),
    );
    const conflicts = detectBatchTimetableConflicts(candidates, unaffectedPeriods);
    if (conflicts.length > 0) {
      throw new BellConflictAbortError(
        conflicts,
        `Bell schedule change creates ${conflicts.length} cross-class teacher/room conflict(s).`,
      );
    }
  }

  for (const upd of toUpdate) {
    await tx
      .update(timetablePeriods)
      .set({
        startTime: upd.startTime,
        endTime: upd.endTime,
        periodType: upd.periodType as any,
        updatedAt: new Date(),
      })
      .where(
        and(eq(timetablePeriods.id, upd.id), eq(timetablePeriods.schoolId, schoolId)),
      );
  }

  return toUpdate.length;
}

export async function saveBellSchedulePeriod(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    classId?: string | null | undefined;
    dayPattern?: "WEEKDAY" | "SATURDAY" | undefined;
    periodNumber: number;
    name: string;
    startTime: string;
    endTime: string;
    periodType: BellPeriodType;
  },
) {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const dayPattern = data.dayPattern || "WEEKDAY";
  const targetClassId = data.classId ?? null;

  await withTenant(schoolId, async (tx) => {
    if (data.id) {
      const existing = await tx.query.bellSchedule.findFirst({
        where: and(
          eq(bellSchedule.id, data.id),
          eq(bellSchedule.schoolId, schoolId),
        ),
      });
      if (
        existing &&
        (existing.classId ?? null) === targetClassId &&
        existing.dayPattern === dayPattern
      ) {
        await tx
          .update(bellSchedule)
          .set({
            periodNumber: data.periodNumber,
            name: data.name,
            startTime: data.startTime,
            endTime: data.endTime,
            periodType: data.periodType,
          })
          .where(
            and(
              eq(bellSchedule.id, data.id),
              eq(bellSchedule.schoolId, schoolId),
            ),
          );
        return;
      }
    }

    await tx.insert(bellSchedule).values({
      schoolId,
      classId: targetClassId,
      dayPattern,
      periodNumber: data.periodNumber,
      name: data.name,
      startTime: data.startTime,
      endTime: data.endTime,
      periodType: data.periodType,
      isActive: true,
    });
  });

  return { success: true };
}

export async function saveBellScheduleCascade(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    classId?: string | null | undefined;
    dayPattern?: "WEEKDAY" | "SATURDAY" | undefined;
    periodNumber: number;
    name: string;
    startTime: string;
    endTime: string;
    periodType: BellPeriodType;
    autoShiftSubsequent: boolean;
    forceSync?: boolean | undefined;
  },
): Promise<BellMutationResult> {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const dayPattern = data.dayPattern || "WEEKDAY";
  const targetClassId = data.classId ?? null;
  const activeYear = await getActiveAcademicYear(schoolId).catch(() => null);

  const { periods: currentPeriods, source } = await getBellScheduleWithMeta(
    schoolId,
    { classId: targetClassId, dayPattern },
  );

  const cascade = computeBellCascadeSlots({
    periods: currentPeriods.map((p: any) => ({
      id: p.id,
      periodNumber: p.periodNumber,
      name: p.name,
      startTime: String(p.startTime).slice(0, 5),
      endTime: String(p.endTime).slice(0, 5),
      periodType: p.periodType as BellPeriodType,
    })),
    editingId: data.id ?? null,
    updated: {
      periodNumber: data.periodNumber,
      name: data.name,
      startTime: data.startTime,
      endTime: data.endTime,
      periodType: data.periodType,
    },
    autoShiftSubsequent: data.autoShiftSubsequent,
  });

  if (!cascade.ok) {
    return { success: false, error: cascade.error };
  }

  try {
    const syncedTimetableCount = await withTenant(schoolId, async (tx) => {
      const forkRequired = Boolean(targetClassId) && source === "SCHOOL_DEFAULT";
      if (forkRequired) {
        await tx
          .update(bellSchedule)
          .set({ isActive: false })
          .where(
            and(
              eq(bellSchedule.schoolId, schoolId),
              eq(bellSchedule.classId, targetClassId!),
              eq(bellSchedule.dayPattern, dayPattern),
            ),
          );
        await tx.insert(bellSchedule).values(
          cascade.slots.map((s) => ({
            schoolId,
            classId: targetClassId,
            dayPattern,
            periodNumber: s.periodNumber,
            name: s.name,
            startTime: s.startTime,
            endTime: s.endTime,
            periodType: s.periodType,
            isActive: true,
          })),
        );
      } else {
        for (const s of cascade.slots) {
          if (s.id) {
            await tx
              .update(bellSchedule)
              .set({
                periodNumber: s.periodNumber,
                name: s.name,
                startTime: s.startTime,
                endTime: s.endTime,
                periodType: s.periodType,
              })
              .where(
                and(eq(bellSchedule.id, s.id), eq(bellSchedule.schoolId, schoolId)),
              );
          } else {
            await tx.insert(bellSchedule).values({
              schoolId,
              classId: targetClassId,
              dayPattern,
              periodNumber: s.periodNumber,
              name: s.name,
              startTime: s.startTime,
              endTime: s.endTime,
              periodType: s.periodType,
              isActive: true,
            });
          }
        }
      }

      if (!activeYear) return 0;
      return await syncTimetablePeriodsWithBellSchedule(tx, {
        schoolId,
        academicYearId: activeYear.id,
        classId: targetClassId,
        dayPattern,
        newBellPeriods: cascade.slots,
        forceSync: data.forceSync,
      });
    });

    return { success: true, syncedTimetableCount };
  } catch (err) {
    if (err instanceof BellConflictAbortError) {
      return {
        success: false,
        errorType: "TIMETABLE_CONFLICT",
        conflicts: err.conflicts,
        error: err.message,
      };
    }
    throw err;
  }
}

export async function retimeInstructionalPeriods(
  actor: AcademicsActor,
  data: {
    classId: string | null;
    targetClassIds?: string[] | undefined;
    dayPattern: "WEEKDAY" | "SATURDAY";
    periodType?: BellPeriodType | "ALL_INSTRUCTIONAL" | undefined;
    targetMinutes: number;
    forceSync?: boolean | undefined;
  },
): Promise<BellMutationResult> {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId).catch(() => null);
  const targetType = data.periodType ?? "REGULAR";
  const scopeClassIds: Array<string | null> =
    data.targetClassIds && data.targetClassIds.length > 0
      ? data.targetClassIds
      : [data.classId];

  try {
    const syncedTimetableCount = await withTenant(schoolId, async (tx) => {
      let totalSynced = 0;
      for (const cid of scopeClassIds) {
        const { periods: currentPeriods, source } =
          await getBellScheduleWithMetaInternal(tx, schoolId, {
            classId: cid,
            dayPattern: data.dayPattern,
          });
        if (currentPeriods.length === 0) continue;

        const retimed = computeRetimeByPeriodType(
          currentPeriods.map((p: any) => ({
            id: p.id,
            periodNumber: p.periodNumber,
            name: p.name,
            startTime: String(p.startTime).slice(0, 5),
            endTime: String(p.endTime).slice(0, 5),
            periodType: p.periodType as BellPeriodType,
          })),
          targetType,
          data.targetMinutes,
        );

        if (!retimed.ok) {
          throw new Error(retimed.error);
        }

        const forkRequired = Boolean(cid) && source === "SCHOOL_DEFAULT";
        if (forkRequired) {
          await tx
            .update(bellSchedule)
            .set({ isActive: false })
            .where(
              and(
                eq(bellSchedule.schoolId, schoolId),
                eq(bellSchedule.classId, cid!),
                eq(bellSchedule.dayPattern, data.dayPattern),
              ),
            );
          await tx.insert(bellSchedule).values(
            retimed.slots.map((s) => ({
              schoolId,
              classId: cid,
              dayPattern: data.dayPattern,
              periodNumber: s.periodNumber,
              name: s.name,
              startTime: s.startTime,
              endTime: s.endTime,
              periodType: s.periodType,
              isActive: true,
            })),
          );
        } else {
          for (const s of retimed.slots) {
            if (s.id) {
              await tx
                .update(bellSchedule)
                .set({ startTime: s.startTime, endTime: s.endTime })
                .where(
                  and(
                    eq(bellSchedule.id, s.id),
                    eq(bellSchedule.schoolId, schoolId),
                  ),
                );
            }
          }
        }

        if (activeYear) {
          totalSynced += await syncTimetablePeriodsWithBellSchedule(tx, {
            schoolId,
            academicYearId: activeYear.id,
            classId: cid,
            dayPattern: data.dayPattern,
            newBellPeriods: retimed.slots,
            forceSync: data.forceSync,
          });
        }
      }
      return totalSynced;
    });

    return { success: true, syncedTimetableCount };
  } catch (err: any) {
    if (err instanceof BellConflictAbortError) {
      return {
        success: false,
        errorType: "TIMETABLE_CONFLICT",
        conflicts: err.conflicts,
        error: err.message,
      };
    }
    if (err instanceof Error && err.message) {
      return { success: false, error: err.message };
    }
    throw err;
  }
}

export async function applyBellScheduleToWing(
  actor: AcademicsActor,
  params: {
    sourceClassId: string;
    targetClassIds: string[];
    dayPattern: "WEEKDAY" | "SATURDAY";
    forceSync?: boolean | undefined;
  },
): Promise<BellMutationResult> {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId).catch(() => null);

  const { periods: sourcePeriods } = await getBellScheduleWithMeta(schoolId, {
    classId: params.sourceClassId,
    dayPattern: params.dayPattern,
  });
  if (sourcePeriods.length === 0) {
    return { success: false, message: "No source periods to copy." };
  }

  try {
    const syncedTimetableCount = await withTenant(schoolId, async (tx) => {
      let totalSynced = 0;
      for (const targetId of params.targetClassIds) {
        await tx
          .update(bellSchedule)
          .set({ isActive: false })
          .where(
            and(
              eq(bellSchedule.schoolId, schoolId),
              eq(bellSchedule.classId, targetId),
              eq(bellSchedule.dayPattern, params.dayPattern),
            ),
          );
        await tx.insert(bellSchedule).values(
          sourcePeriods.map((p: any) => ({
            schoolId,
            classId: targetId,
            dayPattern: params.dayPattern,
            periodNumber: p.periodNumber,
            name: p.name,
            startTime: p.startTime,
            endTime: p.endTime,
            periodType: p.periodType,
            isActive: true,
          })),
        );
        if (activeYear) {
          totalSynced += await syncTimetablePeriodsWithBellSchedule(tx, {
            schoolId,
            academicYearId: activeYear.id,
            classId: targetId,
            dayPattern: params.dayPattern,
            newBellPeriods: sourcePeriods,
            forceSync: params.forceSync,
          });
        }
      }
      return totalSynced;
    });

    return { success: true, syncedTimetableCount };
  } catch (err) {
    if (err instanceof BellConflictAbortError) {
      return {
        success: false,
        errorType: "TIMETABLE_CONFLICT",
        conflicts: err.conflicts,
        error: err.message,
      };
    }
    throw err;
  }
}

export async function resetBellScheduleToDefault(
  actor: AcademicsActor,
  params: {
    classId: string | null;
    dayPattern: "WEEKDAY" | "SATURDAY";
    profile?: BellScheduleProfile | undefined;
    forceSync?: boolean | undefined;
  },
): Promise<BellMutationResult> {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId).catch(() => null);
  const profile = params.profile ?? "STANDARD_DAY";

  try {
    const syncedTimetableCount = await withTenant(schoolId, async (tx) => {
      const schoolRow = await tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
        columns: { board: true, schoolType: true },
      });
      const board = schoolRow?.board || "CBSE";

      let group: ClassGroup =
        schoolRow?.schoolType === "PRIMARY"
          ? "CLASS_1_5"
          : schoolRow?.schoolType === "SENIOR_SECONDARY"
            ? "CLASS_11_12"
            : "CLASS_6_8";

      if (params.classId) {
        const clsRow = await tx.query.classes.findFirst({
          where: and(
            eq(classes.id, params.classId),
            eq(classes.schoolId, schoolId),
          ),
          columns: { gradeLevel: true },
        });
        if (clsRow?.gradeLevel) {
          group = mapGradeLevelToClassGroup(clsRow.gradeLevel);
        }
      }

      const preset = getDefaultBellScheduleSlots(
        board,
        group,
        params.dayPattern,
        profile,
      );

      await tx
        .update(bellSchedule)
        .set({ isActive: false })
        .where(
          and(
            eq(bellSchedule.schoolId, schoolId),
            params.classId
              ? eq(bellSchedule.classId, params.classId)
              : isNull(bellSchedule.classId),
            eq(bellSchedule.dayPattern, params.dayPattern),
          ),
        );

      if (preset.length > 0) {
        await tx.insert(bellSchedule).values(
          preset.map((p) => ({
            schoolId,
            classId: params.classId ?? null,
            dayPattern: params.dayPattern,
            ...p,
            isActive: true,
          })),
        );
      }

      if (!activeYear || preset.length === 0) return 0;
      return await syncTimetablePeriodsWithBellSchedule(tx, {
        schoolId,
        academicYearId: activeYear.id,
        classId: params.classId,
        dayPattern: params.dayPattern,
        newBellPeriods: preset,
        forceSync: params.forceSync,
      });
    });

    return { success: true, syncedTimetableCount };
  } catch (err) {
    if (err instanceof BellConflictAbortError) {
      return {
        success: false,
        errorType: "TIMETABLE_CONFLICT",
        conflicts: err.conflicts,
        error: err.message,
      };
    }
    throw err;
  }
}

export async function cloneWeekdayToSaturday(
  actor: AcademicsActor,
  params: { classId: string | null; forceSync?: boolean | undefined },
): Promise<BellMutationResult> {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId).catch(() => null);

  const { periods: weekdayPeriods } = await getBellScheduleWithMeta(schoolId, {
    classId: params.classId,
    dayPattern: "WEEKDAY",
  });
  if (weekdayPeriods.length === 0) {
    return { success: false, message: "No weekday periods found to clone." };
  }

  const halfDaySlice: typeof weekdayPeriods = [];
  for (const p of weekdayPeriods) {
    if (p.periodType === "LUNCH") break;
    halfDaySlice.push(p);
    if (halfDaySlice.length >= 7) break;
  }

  try {
    const syncedTimetableCount = await withTenant(schoolId, async (tx) => {
      await tx
        .update(bellSchedule)
        .set({ isActive: false })
        .where(
          and(
            eq(bellSchedule.schoolId, schoolId),
            params.classId
              ? eq(bellSchedule.classId, params.classId)
              : isNull(bellSchedule.classId),
            eq(bellSchedule.dayPattern, "SATURDAY"),
          ),
        );
      const satRows = halfDaySlice.map((p: any, idx: number) => ({
        schoolId,
        classId: params.classId,
        dayPattern: "SATURDAY" as const,
        periodNumber: idx + 1,
        name: p.name,
        startTime: p.startTime,
        endTime: p.endTime,
        periodType: p.periodType,
        isActive: true,
      }));
      await tx.insert(bellSchedule).values(satRows);

      if (!activeYear) return 0;
      return await syncTimetablePeriodsWithBellSchedule(tx, {
        schoolId,
        academicYearId: activeYear.id,
        classId: params.classId,
        dayPattern: "SATURDAY",
        newBellPeriods: satRows,
        forceSync: params.forceSync,
      });
    });

    return { success: true, syncedTimetableCount };
  } catch (err) {
    if (err instanceof BellConflictAbortError) {
      return {
        success: false,
        errorType: "TIMETABLE_CONFLICT",
        conflicts: err.conflicts,
        error: err.message,
      };
    }
    throw err;
  }
}

export async function deleteBellSchedulePeriod(
  actor: AcademicsActor,
  id: string,
) {
  assertAdmin(actor);
  await withTenant(actor.schoolId, async (tx) => {
    await tx
      .update(bellSchedule)
      .set({ isActive: false })
      .where(
        and(eq(bellSchedule.id, id), eq(bellSchedule.schoolId, actor.schoolId)),
      );
  });
  return { success: true };
}

export async function getSectionTimetable(schoolId: string, sectionId: string) {
  return await withTenant(schoolId, async (tx) => {
    return tx.query.timetablePeriods.findMany({
      where: and(
        eq(timetablePeriods.schoolId, schoolId),
        eq(timetablePeriods.sectionId, sectionId),
        eq(timetablePeriods.isActive, true),
      ),
      with: {
        subject: true,
        teacher: { columns: { id: true, email: true } },
      },
    });
  });
}

export async function saveTimetablePeriod(
  actor: AcademicsActor,
  data: {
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
  },
): Promise<SaveTimetablePeriodResult> {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId);
  const subjectIdVal = data.subjectId || null;
  const teacherIdVal = data.teacherId || null;

  return await withTenant(schoolId, async (tx) => {
    const section = await tx.query.sections.findFirst({
      where: and(
        eq(sections.id, data.sectionId),
        eq(sections.schoolId, schoolId),
      ),
    });
    if (!section) {
      return {
        success: false,
        errorType: "VALIDATION_ERROR",
        error: "Invalid section specified",
      };
    }

    const resolvedRoom = await resolveTimetableRoom(
      tx,
      schoolId,
      data.roomId,
      data.roomNumber,
    );

    let effectiveId = data.id || null;
    if (!effectiveId) {
      const existingSlot = await tx.query.timetablePeriods.findFirst({
        where: and(
          eq(timetablePeriods.schoolId, schoolId),
          eq(timetablePeriods.academicYearId, activeYear.id),
          eq(timetablePeriods.sectionId, data.sectionId),
          eq(timetablePeriods.dayOfWeek, data.dayOfWeek),
          eq(timetablePeriods.periodNumber, data.periodNumber),
        ),
      });
      if (existingSlot) {
        effectiveId = existingSlot.id;
      }
    }

    const activePeriods = await fetchActiveSchoolPeriods(
      tx,
      schoolId,
      activeYear.id,
    );
    const sameDayActivePeriods = activePeriods.filter(
      (p: any) =>
        p.dayOfWeek === data.dayOfWeek && (!effectiveId || p.id !== effectiveId),
    );

    if (teacherIdVal) {
      const teacherConflict = sameDayActivePeriods.find(
        (p: any) =>
          p.teacherId === teacherIdVal &&
          slotsTimeOverlap(
            {
              startTime: data.startTime,
              endTime: data.endTime,
              periodNumber: data.periodNumber,
            },
            {
              startTime: p.startTime,
              endTime: p.endTime,
              periodNumber: p.periodNumber,
            },
          ),
      );
      if (teacherConflict) {
        return {
          success: false,
          errorType: "TEACHER_CONFLICT",
          error: `Conflict: Teacher is already booked for Period ${data.periodNumber} on ${data.dayOfWeek}.`,
          conflictingEntityId: teacherIdVal,
          conflictingPeriodId: teacherConflict.id,
          conflictingDay: data.dayOfWeek,
          conflictingPeriodNumber: data.periodNumber,
        };
      }
    }

    if (resolvedRoom.roomId || resolvedRoom.canonicalCode) {
      const roomConflict = sameDayActivePeriods.find(
        (p: any) =>
          periodRoomsMatch(resolvedRoom, p) &&
          slotsTimeOverlap(
            {
              startTime: data.startTime,
              endTime: data.endTime,
              periodNumber: data.periodNumber,
            },
            {
              startTime: p.startTime,
              endTime: p.endTime,
              periodNumber: p.periodNumber,
            },
          ),
      );
      if (roomConflict) {
        const displayRoom =
          resolvedRoom.roomNumber || resolvedRoom.canonicalCode || "Room";
        return {
          success: false,
          errorType: "ROOM_CONFLICT",
          error: `ROOM_CONFLICT: Room ${displayRoom} is already booked on ${data.dayOfWeek} (Period ${roomConflict.periodNumber}${roomConflict.startTime ? `, ${roomConflict.startTime}–${roomConflict.endTime}` : ""}).`,
          conflictingPeriodId: roomConflict.id,
          conflictingDay: data.dayOfWeek,
          conflictingPeriodNumber: roomConflict.periodNumber,
        };
      }
    }

    let classSubject = null;
    if (subjectIdVal) {
      classSubject = await tx.query.classSubjects.findFirst({
        where: and(
          eq(classSubjects.schoolId, schoolId),
          eq(classSubjects.classId, section.classId),
          eq(classSubjects.subjectId, subjectIdVal),
        ),
      });
      if (!classSubject) {
        return {
          success: false,
          errorType: "VALIDATION_ERROR",
          error: "Conflict: Selected subject is not mapped to this classroom.",
        };
      }
    }

    if (teacherIdVal && subjectIdVal && classSubject) {
      const activeSectionAllocs = await tx.query.sectionSubjectTeachers.findMany({
        where: and(
          eq(sectionSubjectTeachers.schoolId, schoolId),
          eq(sectionSubjectTeachers.classSubjectId, classSubject.id),
          eq(sectionSubjectTeachers.sectionId, data.sectionId),
          eq(sectionSubjectTeachers.isActive, true),
          isNull(sectionSubjectTeachers.effectiveTo),
        ),
      });

      const isAuthorized =
        activeSectionAllocs.length > 0
          ? activeSectionAllocs.some((a: any) => a.teacherId === teacherIdVal)
          : classSubject.assignedTeacherId === teacherIdVal;

      if (!isAuthorized) {
        return {
          success: false,
          errorType: "VALIDATION_ERROR",
          error:
            "Conflict: Teacher is not assigned or authorized to teach this subject in this section.",
        };
      }
    }

    let persistedId = effectiveId;
    if (effectiveId) {
      await tx
        .update(timetablePeriods)
        .set({
          startTime: data.startTime,
          endTime: data.endTime,
          periodType: data.periodType,
          subjectId: subjectIdVal,
          teacherId: teacherIdVal,
          roomId: resolvedRoom.roomId,
          roomNumber: resolvedRoom.roomNumber,
          ...(data.isManualOverride !== undefined
            ? { isManualOverride: data.isManualOverride }
            : {}),
          isActive: true,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(timetablePeriods.id, effectiveId),
            eq(timetablePeriods.schoolId, schoolId),
          ),
        );
    } else {
      const [inserted] = await tx
        .insert(timetablePeriods)
        .values({
          schoolId,
          academicYearId: activeYear.id,
          sectionId: data.sectionId,
          dayOfWeek: data.dayOfWeek,
          periodNumber: data.periodNumber,
          startTime: data.startTime,
          endTime: data.endTime,
          periodType: data.periodType,
          subjectId: subjectIdVal,
          teacherId: teacherIdVal,
          roomId: resolvedRoom.roomId,
          roomNumber: resolvedRoom.roomNumber,
          isManualOverride: data.isManualOverride ?? false,
        })
        .returning({ id: timetablePeriods.id });
      persistedId = inserted?.id || null;
    }

    try {
      const latestPublishedRun = await tx.query.timetableGenerationRuns.findFirst({
        where: and(
          eq(timetableGenerationRuns.schoolId, schoolId),
          eq(timetableGenerationRuns.status, "PUBLISHED"),
        ),
        orderBy: [desc(timetableGenerationRuns.publishedAt)],
      });
      if (latestPublishedRun) {
        const prevConflicts =
          latestPublishedRun.conflicts &&
          typeof latestPublishedRun.conflicts === "object"
            ? (latestPublishedRun.conflicts as Record<string, unknown>)
            : {};
        await tx
          .update(timetableGenerationRuns)
          .set({
            conflicts: {
              ...prevConflicts,
              manuallyEdited: true,
              statusFlag: "MANUALLY_EDITED",
              lastManualEditAt: new Date().toISOString(),
            },
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(timetableGenerationRuns.id, latestPublishedRun.id),
              eq(timetableGenerationRuns.schoolId, schoolId),
            ),
          );
      }
    } catch {}

    try {
      const reqCtx = getClientRequestContext();
      await insertTenantAuditLogSafely({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "admin@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "timetable_periods",
        recordId: persistedId || data.sectionId,
        purposeId: "academic_scheduling",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: {
          sectionId: data.sectionId,
          dayOfWeek: data.dayOfWeek,
          periodNumber: data.periodNumber,
          roomId: resolvedRoom.roomId,
          roomNumber: resolvedRoom.roomNumber,
        },
      });
      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: persistedId || data.sectionId,
        eventType: "TimetablePeriodSavedEvent",
        payload: {
          sectionId: data.sectionId,
          dayOfWeek: data.dayOfWeek,
          periodNumber: data.periodNumber,
          roomId: resolvedRoom.roomId,
          roomNumber: resolvedRoom.roomNumber,
        },
        status: "PENDING",
      });
    } catch {}

    return { success: true };
  });
}

export async function deleteTimetablePeriod(actor: AcademicsActor, id: string) {
  assertAdmin(actor);
  await withTenant(actor.schoolId, async (tx) => {
    await tx
      .update(timetablePeriods)
      .set({ isActive: false, updatedAt: new Date() })
      .where(
        and(
          eq(timetablePeriods.id, id),
          eq(timetablePeriods.schoolId, actor.schoolId),
        ),
      );
  });
  return { success: true };
}

export async function getSubstitutionsForDate(
  schoolId: string,
  date: string,
  sectionId?: string,
) {
  return await withTenant(schoolId, async (tx) => {
    return tx.query.timetableSubstitutions.findMany({
      where: and(
        eq(timetableSubstitutions.schoolId, schoolId),
        eq(timetableSubstitutions.date, date),
        sectionId ? eq(timetableSubstitutions.sectionId, sectionId) : undefined,
      ),
      with: {
        originalTeacher: { columns: { id: true, email: true } },
        substituteTeacher: { columns: { id: true, email: true } },
        subject: { columns: { id: true, name: true, code: true } },
        section: {
          columns: { id: true, name: true },
          with: { class: { columns: { id: true, displayName: true } } },
        },
        timetablePeriod: {
          columns: {
            id: true,
            periodNumber: true,
            startTime: true,
            endTime: true,
            dayOfWeek: true,
          },
        },
      },
      orderBy: [desc(timetableSubstitutions.createdAt)],
    });
  });
}

export async function createSubstitution(
  actor: AcademicsActor,
  data: {
    date: string;
    timetablePeriodId: string;
    sectionId: string;
    originalTeacherId: string;
    substituteTeacherId?: string | null | undefined;
    subjectId?: string | null | undefined;
    reason?: string | null | undefined;
  },
) {
  if (
    !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"].includes(actor.role)
  ) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }
  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId);

  return await withTenant(schoolId, async (tx) => {
    const period = await tx.query.timetablePeriods.findFirst({
      where: and(
        eq(timetablePeriods.id, data.timetablePeriodId),
        eq(timetablePeriods.schoolId, schoolId),
      ),
    });
    if (!period) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Invalid timetable period",
      });
    }

    if (
      data.substituteTeacherId &&
      data.substituteTeacherId === data.originalTeacherId
    ) {
      throw new TRPCError({
        code: "CONFLICT",
        message:
          "Conflict: Cannot assign the original teacher as their own substitute.",
      });
    }

    const calendarConflict = await tx.query.academicCalendarEvents.findFirst({
      where: and(
        eq(academicCalendarEvents.schoolId, schoolId),
        eq(academicCalendarEvents.academicYearId, activeYear.id),
        eq(academicCalendarEvents.isActive, true),
        eq(academicCalendarEvents.isWorkingDay, false),
        lte(academicCalendarEvents.startDate, data.date),
        gte(academicCalendarEvents.endDate, data.date),
      ),
    });
    if (calendarConflict) {
      throw new TRPCError({
        code: "CONFLICT",
        message: `Conflict: Cannot schedule substitution on a non-working day or holiday (${calendarConflict.title}).`,
      });
    }

    if (data.substituteTeacherId) {
      const subStaff = await tx.query.staff.findFirst({
        where: and(
          eq(staff.schoolId, schoolId),
          eq(staff.userId, data.substituteTeacherId),
          eq(staff.isActive, true),
        ),
        columns: { id: true },
      });
      if (subStaff) {
        const leaveMap = await getActiveApprovedLeaveStaffMap(
          schoolId,
          data.date,
        );
        if (leaveMap.has(subStaff.id)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `Conflict: Substitute teacher is on approved leave on ${data.date}.`,
          });
        }
      }

      const subDayPeriods = await tx.query.timetablePeriods.findMany({
        where: and(
          eq(timetablePeriods.schoolId, schoolId),
          eq(timetablePeriods.academicYearId, activeYear.id),
          eq(timetablePeriods.dayOfWeek, period.dayOfWeek),
          eq(timetablePeriods.teacherId, data.substituteTeacherId),
          eq(timetablePeriods.isActive, true),
        ),
      });
      const subTimetableConflict = subDayPeriods.find((p) =>
        slotsTimeOverlap(
          {
            startTime: period.startTime,
            endTime: period.endTime,
            periodNumber: period.periodNumber,
          },
          {
            startTime: p.startTime,
            endTime: p.endTime,
            periodNumber: p.periodNumber,
          },
        ),
      );
      if (subTimetableConflict) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `Conflict: Substitute teacher is already booked (${subTimetableConflict.startTime}–${subTimetableConflict.endTime}) on ${period.dayOfWeek}.`,
        });
      }

      const subSameDayConfirmed = await tx.query.timetableSubstitutions.findMany({
        where: and(
          eq(timetableSubstitutions.schoolId, schoolId),
          eq(timetableSubstitutions.academicYearId, activeYear.id),
          eq(timetableSubstitutions.date, data.date),
          eq(timetableSubstitutions.substituteTeacherId, data.substituteTeacherId),
          eq(timetableSubstitutions.status, "CONFIRMED"),
        ),
        with: { timetablePeriod: true },
      });
      const subConcurrentConflict = subSameDayConfirmed.find(
        (s) =>
          s.timetablePeriod &&
          slotsTimeOverlap(
            {
              startTime: period.startTime,
              endTime: period.endTime,
              periodNumber: period.periodNumber,
            },
            {
              startTime: s.timetablePeriod.startTime,
              endTime: s.timetablePeriod.endTime,
              periodNumber: s.timetablePeriod.periodNumber,
            },
          ),
      );
      if (subConcurrentConflict) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `Conflict: Substitute teacher is already assigned to another confirmed substitution at ${period.startTime}–${period.endTime} on ${data.date}.`,
        });
      }
    }

    await tx.insert(timetableSubstitutions).values({
      schoolId,
      academicYearId: activeYear.id,
      date: data.date,
      timetablePeriodId: data.timetablePeriodId,
      sectionId: data.sectionId,
      originalTeacherId: data.originalTeacherId,
      substituteTeacherId: data.substituteTeacherId || null,
      subjectId: data.subjectId || null,
      reason: data.reason || null,
      status: data.substituteTeacherId ? "CONFIRMED" : "PENDING",
    });

    return { success: true };
  });
}

export async function updateSubstitutionStatus(
  actor: AcademicsActor,
  id: string,
  status: "PENDING" | "CONFIRMED" | "CANCELLED",
  substituteTeacherId?: string,
) {
  if (
    !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"].includes(actor.role)
  ) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }
  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId);

  return await withTenant(schoolId, async (tx) => {
    const sub = await tx.query.timetableSubstitutions.findFirst({
      where: and(
        eq(timetableSubstitutions.id, id),
        eq(timetableSubstitutions.schoolId, schoolId),
      ),
      with: { timetablePeriod: true },
    });
    if (!sub) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Substitution record not found",
      });
    }

    const effectiveSubTeacherId =
      substituteTeacherId !== undefined
        ? substituteTeacherId
        : sub.substituteTeacherId;

    if (status === "CONFIRMED") {
      if (!effectiveSubTeacherId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Cannot confirm substitution without assigning a substitute teacher.",
        });
      }
      if (effectiveSubTeacherId === sub.originalTeacherId) {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "Conflict: Cannot assign the original teacher as their own substitute.",
        });
      }

      const calendarConflict = await tx.query.academicCalendarEvents.findFirst({
        where: and(
          eq(academicCalendarEvents.schoolId, schoolId),
          eq(academicCalendarEvents.academicYearId, activeYear.id),
          eq(academicCalendarEvents.isActive, true),
          eq(academicCalendarEvents.isWorkingDay, false),
          lte(academicCalendarEvents.startDate, sub.date),
          gte(academicCalendarEvents.endDate, sub.date),
        ),
      });
      if (calendarConflict) {
        throw new TRPCError({
          code: "CONFLICT",
          message: `Conflict: Cannot schedule substitution on a non-working day or holiday (${calendarConflict.title}).`,
        });
      }

      const subStaff = await tx.query.staff.findFirst({
        where: and(
          eq(staff.schoolId, schoolId),
          eq(staff.userId, effectiveSubTeacherId),
          eq(staff.isActive, true),
        ),
        columns: { id: true },
      });
      if (subStaff) {
        const leaveMap = await getActiveApprovedLeaveStaffMap(
          schoolId,
          sub.date,
        );
        if (leaveMap.has(subStaff.id)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `Conflict: Substitute teacher is on approved leave on ${sub.date}.`,
          });
        }
      }

      if (sub.timetablePeriod) {
        const teacherDayPeriods = await tx.query.timetablePeriods.findMany({
          where: and(
            eq(timetablePeriods.schoolId, schoolId),
            eq(timetablePeriods.academicYearId, activeYear.id),
            eq(timetablePeriods.dayOfWeek, sub.timetablePeriod.dayOfWeek),
            eq(timetablePeriods.teacherId, effectiveSubTeacherId),
            eq(timetablePeriods.isActive, true),
          ),
        });
        const subTimetableConflict = teacherDayPeriods.find((tp: any) =>
          slotsTimeOverlap(tp, sub.timetablePeriod!),
        );
        if (subTimetableConflict) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `Conflict: Substitute teacher is already booked for Period ${subTimetableConflict.periodNumber} (${subTimetableConflict.startTime}-${subTimetableConflict.endTime}) on ${sub.timetablePeriod.dayOfWeek}.`,
          });
        }

        const concurrentSubs = await tx.query.timetableSubstitutions.findMany({
          where: and(
            eq(timetableSubstitutions.schoolId, schoolId),
            eq(timetableSubstitutions.academicYearId, activeYear.id),
            eq(timetableSubstitutions.date, sub.date),
            eq(
              timetableSubstitutions.substituteTeacherId,
              effectiveSubTeacherId,
            ),
            eq(timetableSubstitutions.status, "CONFIRMED"),
            ne(timetableSubstitutions.id, id),
          ),
          with: { timetablePeriod: true },
        });
        const overlappingSub = concurrentSubs.find(
          (cs: any) =>
            cs.timetablePeriod &&
            slotsTimeOverlap(cs.timetablePeriod, sub.timetablePeriod!),
        );
        if (overlappingSub) {
          throw new TRPCError({
            code: "CONFLICT",
            message: `Conflict: Substitute teacher is already assigned to another confirmed substitution for Period ${overlappingSub.timetablePeriod?.periodNumber} on ${sub.date}.`,
          });
        }
      }
    }

    await tx
      .update(timetableSubstitutions)
      .set({
        status,
        ...(effectiveSubTeacherId !== undefined
          ? { substituteTeacherId: effectiveSubTeacherId || null }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(timetableSubstitutions.id, id),
          eq(timetableSubstitutions.schoolId, schoolId),
        ),
      );

    return { success: true };
  });
}

export async function getPendingSubstitutions(schoolId: string) {
  const today = new Date().toISOString().split("T")[0]!;
  return await withTenant(schoolId, async (tx) => {
    return tx.query.timetableSubstitutions.findMany({
      where: and(
        eq(timetableSubstitutions.schoolId, schoolId),
        eq(timetableSubstitutions.status, "PENDING"),
        eq(timetableSubstitutions.date, today),
      ),
      with: {
        originalTeacher: { columns: { id: true, email: true } },
        subject: { columns: { id: true, name: true } },
        section: {
          columns: { id: true, name: true },
          with: { class: { columns: { displayName: true } } },
        },
      },
    });
  });
}

export async function getPendingSubstitutionsCount(schoolId: string): Promise<number> {
  const pending = await getPendingSubstitutions(schoolId);
  return pending.length;
}

export async function copyMondayToAllDays(
  actor: AcademicsActor,
  sectionId: string,
): Promise<CopyTimetableResult> {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId);

  return await withTenant(schoolId, async (tx) => {
    const allSchoolPeriods = await fetchActiveSchoolPeriods(
      tx,
      schoolId,
      activeYear.id,
    );
    const mondayPeriods = allSchoolPeriods.filter(
      (p: any) => p.sectionId === sectionId && p.dayOfWeek === "MONDAY",
    );
    if (mondayPeriods.length === 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "No Monday periods configured to copy.",
      });
    }

    const sectionRow = await tx.query.sections.findFirst({
      where: and(eq(sections.id, sectionId), eq(sections.schoolId, schoolId)),
      columns: { classId: true },
    });
    const satMeta = await getBellScheduleWithMetaInternal(tx, schoolId, {
      classId: sectionRow?.classId || null,
      dayPattern: "SATURDAY",
    }).catch(() => ({ periods: [] }));
    const satBellMap = new Map(
      satMeta.periods.map((b: any) => [b.periodNumber, b]),
    );

    const targetDays: Array<
      "TUESDAY" | "WEDNESDAY" | "THURSDAY" | "FRIDAY" | "SATURDAY"
    > = ["TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"];

    const candidates: BatchCandidateSlot[] = [];
    for (const day of targetDays) {
      for (const p of mondayPeriods) {
        let slotStart = p.startTime;
        let slotEnd = p.endTime;
        if (day === "SATURDAY" && satBellMap.size > 0) {
          const satBell: any = satBellMap.get(p.periodNumber);
          if (
            !satBell ||
            satBell.periodType === "BREAK" ||
            satBell.periodType === "LUNCH" ||
            satBell.periodType === "ASSEMBLY"
          ) {
            continue;
          }
          slotStart = satBell.startTime;
          slotEnd = satBell.endTime;
        }
        const resolved = await resolveTimetableRoom(
          tx,
          schoolId,
          p.roomId,
          p.roomNumber,
        );
        candidates.push({
          dayOfWeek: day,
          periodNumber: p.periodNumber,
          startTime: slotStart,
          endTime: slotEnd,
          periodType: p.periodType,
          subjectId: p.subjectId || null,
          teacherId: p.teacherId || null,
          roomId: resolved.roomId,
          roomNumber: resolved.roomNumber,
          canonicalCode: resolved.canonicalCode,
        });
      }
    }

    const otherSectionPeriods = allSchoolPeriods.filter(
      (p: any) => p.sectionId !== sectionId,
    );
    const conflicts = detectBatchTimetableConflicts(
      candidates,
      otherSectionPeriods,
    );
    if (conflicts.length > 0) {
      return {
        success: false as const,
        errorType: "TIMETABLE_CONFLICT" as const,
        copiedCount: 0 as const,
        conflictCount: conflicts.length,
        conflicts,
        error: `Copy aborted: ${conflicts.length} conflict(s) detected across Tue-Sat. Zero periods were saved.`,
      };
    }

    const existingTargetPeriods = allSchoolPeriods.filter(
      (p: any) => p.sectionId === sectionId && p.dayOfWeek !== "MONDAY",
    );
    const existingMap = new Map<string, any>();
    for (const ep of existingTargetPeriods) {
      existingMap.set(`${ep.dayOfWeek}-${ep.periodNumber}`, ep);
    }

    let copiedCount = 0;
    for (const c of candidates) {
      const existing = existingMap.get(`${c.dayOfWeek}-${c.periodNumber}`);
      if (existing) {
        await tx
          .update(timetablePeriods)
          .set({
            startTime: c.startTime,
            endTime: c.endTime,
            periodType: c.periodType as any,
            subjectId: c.subjectId,
            teacherId: c.teacherId,
            roomId: c.roomId,
            roomNumber: c.roomNumber,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(timetablePeriods.id, existing.id),
              eq(timetablePeriods.schoolId, schoolId),
            ),
          );
      } else {
        await tx.insert(timetablePeriods).values({
          schoolId,
          academicYearId: activeYear.id,
          sectionId,
          dayOfWeek: c.dayOfWeek,
          periodNumber: c.periodNumber,
          startTime: c.startTime,
          endTime: c.endTime,
          periodType: c.periodType as any,
          subjectId: c.subjectId,
          teacherId: c.teacherId,
          roomId: c.roomId,
          roomNumber: c.roomNumber,
        });
      }
      copiedCount++;
    }

    return { success: true as const, copiedCount, conflictCount: 0 as const };
  });
}

export async function copyTimetableToSection(
  actor: AcademicsActor,
  sourceSectionId: string,
  targetSectionId: string,
): Promise<CopyTimetableResult> {
  assertAdmin(actor);
  if (sourceSectionId === targetSectionId) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Source and target sections cannot be the same.",
    });
  }

  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId);

  return await withTenant(schoolId, async (tx) => {
    const allSchoolPeriods = await fetchActiveSchoolPeriods(
      tx,
      schoolId,
      activeYear.id,
    );
    const sourcePeriods = allSchoolPeriods.filter(
      (p: any) => p.sectionId === sourceSectionId,
    );
    if (sourcePeriods.length === 0) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Source section has no timetable periods to copy.",
      });
    }

    const [sourceSectionRow, targetSectionRow] = await Promise.all([
      tx.query.sections.findFirst({
        where: and(
          eq(sections.id, sourceSectionId),
          eq(sections.schoolId, schoolId),
        ),
        columns: { id: true, classId: true },
      }),
      tx.query.sections.findFirst({
        where: and(
          eq(sections.id, targetSectionId),
          eq(sections.schoolId, schoolId),
        ),
        columns: { id: true, classId: true },
      }),
    ]);

    const crossClassCopy =
      Boolean(targetSectionRow?.classId) &&
      targetSectionRow!.classId !== sourceSectionRow?.classId;

    const [targetWeekdayBells, targetSatBells] = crossClassCopy
      ? await Promise.all([
          getBellScheduleWithMetaInternal(tx, schoolId, {
            classId: targetSectionRow!.classId,
            dayPattern: "WEEKDAY",
          }).then((r) => r.periods),
          getBellScheduleWithMetaInternal(tx, schoolId, {
            classId: targetSectionRow!.classId,
            dayPattern: "SATURDAY",
          }).then((r) => r.periods),
        ])
      : [[], []];

    const weekdayBellByNum = new Map(
      targetWeekdayBells.map((b: any) => [b.periodNumber, b]),
    );
    const satBellByNum = new Map(
      targetSatBells.map((b: any) => [b.periodNumber, b]),
    );

    const candidates: BatchCandidateSlot[] = [];
    for (const p of sourcePeriods) {
      let startTime = p.startTime;
      let endTime = p.endTime;
      if (crossClassCopy) {
        const isSat = p.dayOfWeek === "SATURDAY";
        const bellMap =
          isSat && satBellByNum.size > 0 ? satBellByNum : weekdayBellByNum;
        const targetBell: any = bellMap.get(p.periodNumber);
        if (isSat && satBellByNum.size > 0 && !targetBell) {
          continue;
        }
        if (targetBell) {
          startTime = targetBell.startTime;
          endTime = targetBell.endTime;
        }
      }

      const resolved = await resolveTimetableRoom(
        tx,
        schoolId,
        p.roomId,
        p.roomNumber,
      );
      candidates.push({
        dayOfWeek: p.dayOfWeek,
        periodNumber: p.periodNumber,
        startTime,
        endTime,
        periodType: p.periodType,
        subjectId: p.subjectId || null,
        teacherId: p.teacherId || null,
        roomId: resolved.roomId,
        roomNumber: resolved.roomNumber,
        canonicalCode: resolved.canonicalCode,
      });
    }

    const otherSectionPeriods = allSchoolPeriods.filter(
      (p: any) => p.sectionId !== targetSectionId,
    );
    const conflicts = detectBatchTimetableConflicts(
      candidates,
      otherSectionPeriods,
    );
    if (conflicts.length > 0) {
      return {
        success: false as const,
        errorType: "TIMETABLE_CONFLICT" as const,
        copiedCount: 0 as const,
        conflictCount: conflicts.length,
        conflicts,
        error: `Copy aborted: ${conflicts.length} conflict(s) detected for target section. Zero periods were saved.`,
      };
    }

    const existingTargetPeriods = allSchoolPeriods.filter(
      (p: any) => p.sectionId === targetSectionId,
    );
    const existingMap = new Map<string, any>();
    for (const ep of existingTargetPeriods) {
      existingMap.set(`${ep.dayOfWeek}-${ep.periodNumber}`, ep);
    }

    let copiedCount = 0;
    for (const c of candidates) {
      const existing = existingMap.get(`${c.dayOfWeek}-${c.periodNumber}`);
      if (existing) {
        await tx
          .update(timetablePeriods)
          .set({
            startTime: c.startTime,
            endTime: c.endTime,
            periodType: c.periodType as any,
            subjectId: c.subjectId,
            teacherId: c.teacherId,
            roomId: c.roomId,
            roomNumber: c.roomNumber,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(timetablePeriods.id, existing.id),
              eq(timetablePeriods.schoolId, schoolId),
            ),
          );
      } else {
        await tx.insert(timetablePeriods).values({
          schoolId,
          academicYearId: activeYear.id,
          sectionId: targetSectionId,
          dayOfWeek: c.dayOfWeek,
          periodNumber: c.periodNumber,
          startTime: c.startTime,
          endTime: c.endTime,
          periodType: c.periodType as any,
          subjectId: c.subjectId,
          teacherId: c.teacherId,
          roomId: c.roomId,
          roomNumber: c.roomNumber,
        });
      }
      copiedCount++;
    }

    return { success: true as const, copiedCount, conflictCount: 0 as const };
  });
}

export async function clearSectionTimetable(
  actor: AcademicsActor,
  sectionId: string,
) {
  assertAdmin(actor);
  const activeYear = await getActiveAcademicYear(actor.schoolId);
  await withTenant(actor.schoolId, async (tx) => {
    await tx
      .update(timetablePeriods)
      .set({ isActive: false, updatedAt: new Date() })
      .where(
        and(
          eq(timetablePeriods.schoolId, actor.schoolId),
          eq(timetablePeriods.academicYearId, activeYear.id),
          eq(timetablePeriods.sectionId, sectionId),
          eq(timetablePeriods.isActive, true),
        ),
      );
  });
  return { success: true };
}

const DAY_NUMBER_TO_NAME = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
] as const;

const DAY_NAME_TO_NUMBER: Record<string, number> = {
  MONDAY: 1,
  TUESDAY: 2,
  WEDNESDAY: 3,
  THURSDAY: 4,
  FRIDAY: 5,
  SATURDAY: 6,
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

export async function generateSectionTimetablePreview(
  actor: AcademicsActor,
  sectionId: string,
): Promise<TimetablePreviewResult> {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId);

  const {
    section,
    classSubjs,
    existingPeriods,
    allocations,
    bellPeriods,
    satBellPeriods,
    schoolRow,
    otherPeriods,
  } = await withTenant(schoolId, async (tx) => {
    const sec = await tx.query.sections.findFirst({
      where: and(
        eq(sections.id, sectionId),
        eq(sections.schoolId, schoolId),
        eq(sections.isActive, true),
      ),
      with: { class: true },
    });
    if (!sec) {
      return {
        section: null,
        classSubjs: [],
        existingPeriods: [],
        allocations: [],
        bellPeriods: [],
        satBellPeriods: [],
        schoolRow: null,
        otherPeriods: [],
      };
    }

    const [
      subjs,
      existing,
      allocs,
      wkBell,
      stBell,
      sRow,
      others,
    ] = await Promise.all([
      tx.query.classSubjects.findMany({
        where: and(
          eq(classSubjects.schoolId, schoolId),
          eq(classSubjects.classId, sec.classId),
        ),
        with: { subject: true },
      }),
      tx.query.timetablePeriods.findMany({
        where: and(
          eq(timetablePeriods.schoolId, schoolId),
          eq(timetablePeriods.academicYearId, activeYear.id),
          eq(timetablePeriods.sectionId, sectionId),
          eq(timetablePeriods.isActive, true),
        ),
        with: { subject: true },
      }),
      tx.query.sectionSubjectTeachers.findMany({
        where: and(
          eq(sectionSubjectTeachers.schoolId, schoolId),
          eq(sectionSubjectTeachers.sectionId, sectionId),
          eq(sectionSubjectTeachers.isActive, true),
          isNull(sectionSubjectTeachers.effectiveTo),
        ),
      }),
      getBellScheduleWithMetaInternal(tx, schoolId, {
        classId: sec.classId,
        dayPattern: "WEEKDAY",
      }).then((r) => r.periods),
      getBellScheduleWithMetaInternal(tx, schoolId, {
        classId: sec.classId,
        dayPattern: "SATURDAY",
      }).then((r) => r.periods),
      tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
        columns: { board: true },
      }),
      tx.query.timetablePeriods.findMany({
        where: and(
          eq(timetablePeriods.schoolId, schoolId),
          eq(timetablePeriods.academicYearId, activeYear.id),
          ne(timetablePeriods.sectionId, sectionId),
          eq(timetablePeriods.isActive, true),
        ),
      }),
    ]);

    return {
      section: sec,
      classSubjs: subjs,
      existingPeriods: existing,
      allocations: allocs,
      bellPeriods: wkBell,
      satBellPeriods: stBell,
      schoolRow: sRow,
      otherPeriods: others,
    };
  });

  if (!section) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message:
        "Invalid section specified: Section does not belong to your institution or is inactive.",
    });
  }

  if (bellPeriods.length === 0) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "No active bell schedule configured for this school. Please configure or top up bell schedule periods first.",
    });
  }

  const fiveDay = isFiveDayBoard(schoolRow?.board || "CBSE");
  const weekdaySlotNums = bellPeriods
    .filter((p: any) => !NON_SCHEDULABLE_BELL_TYPES.has(p.periodType))
    .map((p: any) => p.periodNumber);
  const satSource = satBellPeriods.length > 0 ? satBellPeriods : bellPeriods;
  const satSlotNums = satSource
    .filter((p: any) => !NON_SCHEDULABLE_BELL_TYPES.has(p.periodType))
    .map((p: any) => p.periodNumber);

  const workingDays =
    fiveDay || satSlotNums.length === 0 ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6];
  const workingDaysCount = workingDays.length;
  const dayPeriodNumbers: Record<number, number[]> = {
    1: weekdaySlotNums,
    2: weekdaySlotNums,
    3: weekdaySlotNums,
    4: weekdaySlotNums,
    5: weekdaySlotNums,
    ...(workingDays.includes(6) ? { 6: satSlotNums } : {}),
  };
  const instructionPeriodsPerDay = Math.max(1, weekdaySlotNums.length);
  const totalAvailableSlots = workingDays.reduce(
    (sum, d) => sum + (dayPeriodNumbers[d]?.length ?? 0),
    0,
  );

  const subjectsInput: SubjectWorkloadInput[] = classSubjs.map((cs: any) => ({
    id: cs.id,
    name: cs.subject?.name || "Subject",
    code: cs.subject?.code,
    weeklyPeriods: cs.periodsPerWeek ?? 5,
    isLabOrPractical:
      cs.subject?.subjectType === "PRACTICAL" ||
      /lab|practical|physics|chemistry|biology|computer/i.test(
        cs.subject?.name || "",
      ),
  }));

  const existingSlots: ScheduleSlot[] = existingPeriods
    .filter((p: any) => p.isManualOverride === true)
    .map((p: any) => {
      const matchingCs = classSubjs.find(
        (cs: any) => cs.subjectId === p.subjectId || cs.id === p.subjectId,
      );
      return {
        dayOfWeek: DAY_NAME_TO_NUMBER[p.dayOfWeek] || 1,
        periodNumber: p.periodNumber,
        subjectId: matchingCs ? matchingCs.id : p.subjectId || "",
        subjectName: p.subject?.name || matchingCs?.subject?.name || "Subject",
        teacherId: p.teacherId || undefined,
        roomId: p.roomId || p.roomNumber || undefined,
        isManualOverride: true,
      };
    });

  const fitReport = validateWorkloadFit({
    workingDaysCount,
    instructionPeriodsPerDay,
    subjects: subjectsInput,
    totalAvailableSlots,
  });

  const scheduleResult = generateDeterministicSchedule({
    workingDays,
    instructionPeriodsPerDay,
    subjects: subjectsInput,
    existingSlots,
    dayPeriodNumbers,
  });

  const allocMap = new Map<string, any[]>();
  for (const alloc of allocations) {
    const list = allocMap.get(alloc.classSubjectId) || [];
    list.push(alloc);
    allocMap.set(alloc.classSubjectId, list);
  }

  for (const slot of scheduleResult.slots) {
    if (slot.isManualOverride && slot.teacherId) continue;
    const activeAllocations = allocMap.get(slot.subjectId) || [];
    const primaryAlloc = activeAllocations.find((a) => a.isPrimary);
    if (activeAllocations.length === 1) {
      slot.teacherId = activeAllocations[0]!.teacherId;
    } else if (primaryAlloc) {
      slot.teacherId = primaryAlloc.teacherId;
    } else {
      slot.teacherId = undefined;
    }
  }

  const needsAssignmentMap = new Map<
    string,
    {
      subjectId: string;
      subjectName: string;
      unassignedCount: number;
      reason?: string;
    }
  >();

  for (const slot of scheduleResult.slots) {
    if (!slot.teacherId) {
      const activeAllocations = allocMap.get(slot.subjectId) || [];
      const reason =
        activeAllocations.length === 0
          ? "NO_ALLOCATION"
          : "AMBIGUOUS_MULTIPLE_ALLOCATIONS";
      const entry = needsAssignmentMap.get(slot.subjectId) || {
        subjectId: slot.subjectId,
        subjectName: slot.subjectName,
        unassignedCount: 0,
        reason,
      };
      entry.unassignedCount++;
      needsAssignmentMap.set(slot.subjectId, entry);
    }
  }

  const bellTimeByDayAndPeriod = new Map<
    string,
    { startTime: string; endTime: string }
  >();
  for (const bp of bellPeriods as any[]) {
    for (const d of [1, 2, 3, 4, 5]) {
      bellTimeByDayAndPeriod.set(`${d}-${bp.periodNumber}`, {
        startTime: String(bp.startTime).slice(0, 5),
        endTime: String(bp.endTime).slice(0, 5),
      });
    }
  }
  for (const bp of satSource as any[]) {
    bellTimeByDayAndPeriod.set(`6-${bp.periodNumber}`, {
      startTime: String(bp.startTime).slice(0, 5),
      endTime: String(bp.endTime).slice(0, 5),
    });
  }

  const clashCandidates = [
    ...scheduleResult.slots.map((s) => {
      const bt = bellTimeByDayAndPeriod.get(`${s.dayOfWeek}-${s.periodNumber}`);
      return {
        dayOfWeek: s.dayOfWeek,
        periodNumber: s.periodNumber,
        startTime: bt?.startTime ?? null,
        endTime: bt?.endTime ?? null,
        classId: sectionId,
        teacherId: s.teacherId || null,
        roomId: s.roomId || null,
      };
    }),
    ...otherPeriods.map((p: any) => ({
      dayOfWeek: DAY_NAME_TO_NUMBER[p.dayOfWeek] || 1,
      periodNumber: p.periodNumber,
      startTime: p.startTime ? String(p.startTime).slice(0, 5) : null,
      endTime: p.endTime ? String(p.endTime).slice(0, 5) : null,
      classId: p.sectionId,
      teacherId: p.teacherId || null,
      roomId: p.roomId || p.roomNumber || null,
    })),
  ];

  const allClashes = checkScheduleClashes(clashCandidates);
  const clashes = allClashes.filter((c) =>
    scheduleResult.slots.some(
      (s) => s.dayOfWeek === c.dayOfWeek && s.periodNumber === c.periodNumber,
    ),
  );

  return {
    fits: fitReport.fits,
    fitReport,
    slots: scheduleResult.slots,
    clashes,
    needsAssignmentReport: Array.from(needsAssignmentMap.values()),
    unassignedPeriodsCount: scheduleResult.unassignedPeriodsCount,
  };
}

export async function commitSectionTimetable(
  actor: AcademicsActor,
  sectionId: string,
  slots: ScheduleSlot[],
): Promise<CommitTimetableResult> {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const activeYear = await getActiveAcademicYear(schoolId);

  const {
    section,
    classSubjs,
    existingPeriods,
    bellPeriods,
    satBellPeriods,
    allSchoolPeriods,
  } = await withTenant(schoolId, async (tx) => {
    const sec = await tx.query.sections.findFirst({
      where: and(
        eq(sections.id, sectionId),
        eq(sections.schoolId, schoolId),
        eq(sections.isActive, true),
      ),
    });
    if (!sec) {
      return {
        section: null,
        classSubjs: [],
        existingPeriods: [],
        bellPeriods: [],
        satBellPeriods: [],
        allSchoolPeriods: [],
      };
    }

    const [subjs, existing, wkBells, stBells, allPeriods] = await Promise.all([
      tx.query.classSubjects.findMany({
        where: and(
          eq(classSubjects.schoolId, schoolId),
          eq(classSubjects.classId, sec.classId),
        ),
      }),
      tx.query.timetablePeriods.findMany({
        where: and(
          eq(timetablePeriods.schoolId, schoolId),
          eq(timetablePeriods.academicYearId, activeYear.id),
          eq(timetablePeriods.sectionId, sectionId),
        ),
      }),
      getBellScheduleWithMetaInternal(tx, schoolId, {
        classId: sec.classId,
        dayPattern: "WEEKDAY",
      }).then((r) => r.periods),
      getBellScheduleWithMetaInternal(tx, schoolId, {
        classId: sec.classId,
        dayPattern: "SATURDAY",
      }).then((r) => r.periods),
      fetchActiveSchoolPeriods(tx, schoolId, activeYear.id),
    ]);

    return {
      section: sec,
      classSubjs: subjs,
      existingPeriods: existing,
      bellPeriods: wkBells,
      satBellPeriods: stBells,
      allSchoolPeriods: allPeriods,
    };
  });

  if (!section) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message:
        "Invalid section specified: Section does not belong to your institution.",
    });
  }

  const bellMap = new Map<number, any>();
  for (const bp of bellPeriods) bellMap.set(bp.periodNumber, bp);
  const satBellMap = new Map<number, any>();
  for (const bp of satBellPeriods) satBellMap.set(bp.periodNumber, bp);

  const classSubjMap = new Map<string, string>();
  for (const cs of classSubjs) {
    classSubjMap.set(cs.id, cs.subjectId);
    classSubjMap.set(cs.subjectId, cs.subjectId);
  }

  const existingMap = new Map<string, any>();
  for (const ep of existingPeriods) {
    if (ep.sectionId !== sectionId) continue;
    existingMap.set(`${ep.dayOfWeek}-${ep.periodNumber}`, ep);
  }

  const batchCandidates: BatchCandidateSlot[] = [];
  for (const slot of slots) {
    const dayOfWeek = DAY_NUMBER_TO_NAME[slot.dayOfWeek - 1];
    if (!dayOfWeek) continue;
    const existingSlot = existingMap.get(`${dayOfWeek}-${slot.periodNumber}`);
    if (
      existingSlot &&
      existingSlot.isActive &&
      existingSlot.isManualOverride === true &&
      !slot.isManualOverride
    ) {
      continue;
    }

    const bell =
      dayOfWeek === "SATURDAY" && satBellMap.size > 0
        ? satBellMap.get(slot.periodNumber)
        : bellMap.get(slot.periodNumber);
    if (dayOfWeek === "SATURDAY" && satBellMap.size > 0 && !bell) {
      continue;
    }
    const startTime = bell?.startTime || "08:30";
    const endTime = bell?.endTime || "09:15";
    const periodType = (bell?.periodType || "REGULAR") as string;
    const isUuidRoom =
      typeof slot.roomId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        slot.roomId,
      );
    const resolvedRoom = await resolveTimetableRoom(
      db,
      schoolId,
      isUuidRoom ? slot.roomId : null,
      !isUuidRoom ? slot.roomId || null : null,
    );

    batchCandidates.push({
      dayOfWeek,
      periodNumber: slot.periodNumber,
      startTime,
      endTime,
      periodType,
      subjectId: slot.subjectId || null,
      teacherId: slot.teacherId || null,
      roomId: resolvedRoom.roomId,
      roomNumber: resolvedRoom.roomNumber,
      canonicalCode: resolvedRoom.canonicalCode,
    });
  }

  if (batchCandidates.length > 0) {
    const otherSectionsPeriods = allSchoolPeriods.filter(
      (p: any) => p.sectionId !== sectionId,
    );
    const batchConflicts = detectBatchTimetableConflicts(
      batchCandidates,
      otherSectionsPeriods,
    );
    if (batchConflicts.length > 0) {
      return {
        success: false,
        errorType: "TIMETABLE_CONFLICT",
        conflicts: batchConflicts,
        error: `Commit aborted: ${batchConflicts.length} conflict(s) detected. Zero periods were saved.`,
        upsertedCount: 0,
        deactivatedCount: 0,
        preservedOverridesCount: 0,
      };
    }
  }

  let upsertedCount = 0;
  let preservedOverridesCount = 0;
  const processedKeys = new Set<string>();

  for (const slot of slots) {
    const dayOfWeek = DAY_NUMBER_TO_NAME[slot.dayOfWeek - 1];
    if (!dayOfWeek) continue;
    const key = `${dayOfWeek}-${slot.periodNumber}`;
    processedKeys.add(key);

    const existingSlot = existingMap.get(key);
    if (
      existingSlot &&
      existingSlot.isActive &&
      existingSlot.isManualOverride === true &&
      !slot.isManualOverride
    ) {
      preservedOverridesCount++;
      continue;
    }

    const bell =
      dayOfWeek === "SATURDAY" && satBellMap.size > 0
        ? satBellMap.get(slot.periodNumber)
        : bellMap.get(slot.periodNumber);
    if (dayOfWeek === "SATURDAY" && satBellMap.size > 0 && !bell) {
      continue;
    }
    const startTime = bell?.startTime || "08:30";
    const endTime = bell?.endTime || "09:15";
    const periodType = (bell?.periodType || "REGULAR") as any;
    const resolvedSubjectId = slot.subjectId
      ? classSubjMap.get(slot.subjectId) || slot.subjectId
      : null;
    const isUuidRoom =
      typeof slot.roomId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        slot.roomId,
      );

    const saveRes = await saveTimetablePeriod(actor, {
      ...(existingSlot ? { id: existingSlot.id } : {}),
      sectionId,
      dayOfWeek,
      periodNumber: slot.periodNumber,
      startTime,
      endTime,
      periodType,
      subjectId: resolvedSubjectId,
      teacherId: slot.teacherId || null,
      roomId: isUuidRoom ? slot.roomId! : null,
      roomNumber: !isUuidRoom ? slot.roomId || null : null,
      isManualOverride: slot.isManualOverride ?? false,
    });

    if (!saveRes.success) {
      throw new TRPCError({ code: "CONFLICT", message: saveRes.error });
    }
    upsertedCount++;
  }

  let deactivatedCount = 0;
  await withTenant(schoolId, async (tx) => {
    for (const ep of existingPeriods) {
      if (ep.sectionId !== sectionId || !ep.isActive) continue;
      const key = `${ep.dayOfWeek}-${ep.periodNumber}`;
      if (!processedKeys.has(key)) {
        if (ep.isManualOverride === true) {
          preservedOverridesCount++;
          continue;
        }
        await tx
          .update(timetablePeriods)
          .set({ isActive: false, updatedAt: new Date() })
          .where(
            and(
              eq(timetablePeriods.id, ep.id),
              eq(timetablePeriods.schoolId, schoolId),
            ),
          );
        deactivatedCount++;
      }
    }
  });

  return {
    success: true,
    upsertedCount,
    deactivatedCount,
    preservedOverridesCount,
  };
}

export async function getTeacherLeaveStatusForDate(
  schoolId: string,
  dateStr?: string,
): Promise<Record<string, { isOnLeave: boolean; leaveEndDate?: string }>> {
  const availability = await getTeachingStaffAvailability(schoolId, dateStr);
  const result: Record<
    string,
    { isOnLeave: boolean; leaveEndDate?: string }
  > = {};
  for (const t of availability) {
    result[t.id] = {
      isOnLeave: t.isOnLeave,
      ...(t.leaveEndDate ? { leaveEndDate: t.leaveEndDate } : {}),
    };
  }
  return result;
}

export async function getBellSchedulePageData(
  schoolId: string,
  params?: {
    classId?: string | undefined;
    dayPattern?: string | undefined;
  },
) {
  const [schoolRow, activeYear] = await Promise.all([
    withTenant(schoolId, async (tx) =>
      tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
        columns: { board: true },
      }),
    ),
    getActiveAcademicYear(schoolId).catch(() => null),
  ]);

  const classList = activeYear
    ? await withTenant(schoolId, async (tx) =>
        tx.query.classes.findMany({
          where: and(
            eq(classes.schoolId, schoolId),
            eq(classes.academicYearId, activeYear.id),
            eq(classes.isActive, true),
            isNull(classes.deletedAt),
          ),
          columns: {
            id: true,
            gradeLevel: true,
            displayName: true,
            sortOrder: true,
          },
          orderBy: [asc(classes.sortOrder)],
        }),
      )
    : [];

  const initialClassId =
    params?.classId && classList.some((c) => c.id === params.classId)
      ? params.classId
      : null;
  const initialDayPattern: "WEEKDAY" | "SATURDAY" =
    params?.dayPattern === "SATURDAY" ? "SATURDAY" : "WEEKDAY";

  const initialMeta = await getBellScheduleWithMeta(schoolId, {
    classId: initialClassId,
    dayPattern: initialDayPattern,
  }).catch(() => ({ periods: [], source: "SCHOOL_DEFAULT" as const }));

  return {
    initialPeriods: initialMeta.periods,
    initialSource: initialMeta.source,
    initialClassId,
    initialDayPattern,
    classes: classList,
    schoolBoard: schoolRow?.board || "CBSE",
  };
}

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) || "";
  } catch {
    return "";
  }
}

export async function getSubstitutionsWorkbenchPageData(
  actor: AcademicsActor,
) {
  if (
    !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "VICE_PRINCIPAL"].includes(
      actor.role,
    )
  ) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }
  const schoolId = actor.schoolId;

  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(
    2,
    "0",
  )}-${String(now.getDate()).padStart(2, "0")}`;
  const startOfDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    0,
    0,
    0,
    0,
  );
  const endOfDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999,
  );
  const dayNames = [
    "SUNDAY",
    "MONDAY",
    "TUESDAY",
    "WEDNESDAY",
    "THURSDAY",
    "FRIDAY",
    "SATURDAY",
  ];
  const todayDayOfWeek = dayNames[now.getDay()] ?? "MONDAY";

  const [allStaff, approvedLeavesToday, todayPeriods, todaySubs] =
    await withTenant(schoolId, async (tx) =>
      Promise.all([
        tx.query.staff.findMany({
          where: and(
            eq(staff.schoolId, schoolId),
            eq(staff.isActive, true),
            isNull(staff.deletedAt),
          ),
          columns: {
            id: true,
            userId: true,
            employeeCode: true,
            firstNameEncrypted: true,
            lastNameEncrypted: true,
          },
          with: { designation: { columns: { isTeaching: true } } },
        }),
        tx.query.leaveRequests.findMany({
          where: and(
            eq(leaveRequests.schoolId, schoolId),
            eq(leaveRequests.status, "HR_APPROVED"),
            lte(leaveRequests.startDate, endOfDay),
            gte(leaveRequests.endDate, startOfDay),
          ),
          columns: { id: true, staffId: true },
        }),
        tx.query.timetablePeriods.findMany({
          where: and(
            eq(timetablePeriods.schoolId, schoolId),
            eq(timetablePeriods.dayOfWeek, todayDayOfWeek as any),
          ),
          with: {
            section: {
              columns: { id: true, name: true },
              with: { class: { columns: { displayName: true } } },
            },
            subject: { columns: { id: true, name: true } },
          },
        }),
        tx.query.timetableSubstitutions.findMany({
          where: and(
            eq(timetableSubstitutions.schoolId, schoolId),
            eq(timetableSubstitutions.date, todayIso),
          ),
          with: {
            timetablePeriod: {
              columns: {
                id: true,
                periodNumber: true,
                startTime: true,
                endTime: true,
              },
            },
            section: {
              columns: { id: true, name: true },
              with: { class: { columns: { displayName: true } } },
            },
            subject: { columns: { id: true, name: true } },
          },
        }),
      ]),
    );

  const onLeaveStaffIds = new Set(
    approvedLeavesToday.map((l) => l.staffId).filter(Boolean),
  );
  const staffNameByUserId = new Map<string, string>();
  const absentTeacherUserIds = new Set<string>();
  const availableTeachers: Array<{
    userId: string;
    name: string;
    employeeCode: string | null;
  }> = [];

  for (const st of allStaff as any[]) {
    const fullName =
      `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim();
    const label = fullName || st.employeeCode || "Faculty";
    if (st.userId) {
      staffNameByUserId.set(st.userId, label);
      if (onLeaveStaffIds.has(st.id)) {
        absentTeacherUserIds.add(st.userId);
      } else {
        availableTeachers.push({
          userId: st.userId,
          name: label,
          employeeCode: st.employeeCode ?? null,
        });
      }
    }
  }

  const coveredPeriodIds = new Set(
    (todaySubs as any[])
      .filter((s) => s.status !== "CANCELLED")
      .map((s) => s.timetablePeriodId),
  );

  const uncoveredPeriods = (todayPeriods as any[])
    .filter(
      (p) =>
        p.teacherId &&
        absentTeacherUserIds.has(p.teacherId) &&
        !coveredPeriodIds.has(p.id),
    )
    .map((p) => ({
      periodId: p.id,
      periodNumber: p.periodNumber,
      startTime: p.startTime,
      endTime: p.endTime,
      sectionId: p.sectionId,
      sectionLabel:
        `${p.section?.class?.displayName ?? "Class"} ${p.section?.name ?? ""}`.trim(),
      subjectId: p.subjectId ?? null,
      subjectName: p.subject?.name ?? "Subject",
      originalTeacherUserId: p.teacherId,
      originalTeacherName:
        staffNameByUserId.get(p.teacherId) ?? "Absent Teacher",
    }))
    .sort((a, b) => a.periodNumber - b.periodNumber);

  const existingSubstitutions = (todaySubs as any[]).map((s) => ({
    id: s.id,
    date: s.date,
    timetablePeriodId: s.timetablePeriodId,
    periodLabel: s.timetablePeriod
      ? `Period ${s.timetablePeriod.periodNumber} (${s.timetablePeriod.startTime}–${s.timetablePeriod.endTime})`
      : "Period",
    sectionLabel:
      `${s.section?.class?.displayName ?? "Class"} ${s.section?.name ?? ""}`.trim(),
    subjectName: s.subject?.name ?? "Subject",
    originalTeacherName:
      staffNameByUserId.get(s.originalTeacherId) ?? "Faculty",
    substituteTeacherId: s.substituteTeacherId ?? null,
    substituteTeacherName: s.substituteTeacherId
      ? staffNameByUserId.get(s.substituteTeacherId) ?? "Faculty"
      : null,
    status: s.status,
    reason: s.reason ?? null,
  }));

  return {
    todayIso,
    todayDayOfWeek,
    uncoveredPeriods,
    existingSubstitutions,
    availableTeachers,
  };
}

export async function getTimetableGeneratorPageData(schoolId: string) {
  return await withTenant(schoolId, async (tx) => {
    const [years, classRows, sectionRows, bellRows, latestRun] =
      await Promise.all([
        tx.query.academicYears.findMany({
          where: eq(academicYears.schoolId, schoolId),
          orderBy: [desc(academicYears.startDate)],
          columns: { id: true, label: true, isActive: true },
        }),
        tx.query.classes.findMany({
          where: and(
            eq(classes.schoolId, schoolId),
            eq(classes.isActive, true),
            isNull(classes.deletedAt),
          ),
          orderBy: [asc(classes.sortOrder)],
          columns: { id: true, displayName: true },
        }),
        tx.query.sections.findMany({
          where: and(
            eq(sections.schoolId, schoolId),
            eq(sections.isActive, true),
            isNull(sections.deletedAt),
          ),
          orderBy: [asc(sections.name)],
          columns: { id: true, name: true, classId: true },
        }),
        tx.query.bellSchedule.findMany({
          where: and(
            eq(bellSchedule.schoolId, schoolId),
            eq(bellSchedule.isActive, true),
          ),
          columns: { id: true },
        }),
        tx.query.timetableGenerationRuns.findFirst({
          where: eq(timetableGenerationRuns.schoolId, schoolId),
          orderBy: [desc(timetableGenerationRuns.createdAt)],
          columns: {
            id: true,
            configId: true,
            status: true,
            qualityScore: true,
            timetableVersion: true,
            conflicts: true,
          },
        }),
      ]);

    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
    return {
      years,
      sections: sectionRows.map((s) => ({
        id: s.id,
        label: `${classMap.get(s.classId) || "Class"} - ${s.name}`,
      })),
      bellPeriodsCount: bellRows.length,
      latestRun: latestRun
        ? {
            ...latestRun,
            conflicts: (latestRun.conflicts as Record<string, unknown>) || {},
          }
        : null,
    };
  });
}

export async function getCompareTimetablePageData(
  schoolId: string,
  runId: string,
) {
  const draft = await getTimetableDraftGrid(schoolId, runId).catch(() => null);
  if (!draft) return null;

  const { sectionOptions, currentSlots } = await withTenant(
    schoolId,
    async (tx) => {
      const [classRows, sectionRows, subjectRows, activePeriods] =
        await Promise.all([
          tx.query.classes.findMany({
            where: and(
              eq(classes.schoolId, schoolId),
              eq(classes.isActive, true),
              isNull(classes.deletedAt),
            ),
            columns: { id: true, displayName: true },
          }),
          tx.query.sections.findMany({
            where: and(
              eq(sections.schoolId, schoolId),
              eq(sections.isActive, true),
              isNull(sections.deletedAt),
            ),
            orderBy: [asc(sections.name)],
            columns: { id: true, name: true, classId: true },
          }),
          tx.query.subjects.findMany({
            where: eq(subjects.schoolId, schoolId),
            columns: { id: true, name: true },
          }),
          tx.query.timetablePeriods.findMany({
            where: and(
              eq(timetablePeriods.schoolId, schoolId),
              eq(timetablePeriods.isActive, true),
            ),
            orderBy: [asc(timetablePeriods.periodNumber)],
          }),
        ]);

      const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
      const subjMap = new Map(subjectRows.map((s) => [s.id, s.name]));

      return {
        sectionOptions: sectionRows.map((s) => ({
          id: s.id,
          label: `${classMap.get(s.classId) || "Class"} - ${s.name}`,
        })),
        currentSlots: activePeriods.map((p) => ({
          sectionId: p.sectionId,
          dayOfWeek: p.dayOfWeek,
          periodNumber: p.periodNumber,
          subjectName: p.subjectId
            ? subjMap.get(p.subjectId) || "Subject"
            : "Free",
          teacherName: p.teacherId || "—",
          roomNumber: p.roomNumber,
        })),
      };
    },
  );

  return {
    runId: draft.runId,
    timetableVersion: draft.timetableVersion,
    sections: sectionOptions,
    currentSlots,
    draftSlots: draft.slots,
  };
}
