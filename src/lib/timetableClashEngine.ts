import { db } from "@schoolmitra/database";
import { withTenant } from "./tenant";
import {
  examSchedules,
  examRoomAllocations,
  examRoomInvigilators,
  timetablePeriods,
  timetableSubstitutions,
  rooms,
  userRoles,
  roles,
  users,
  staff,
} from "@schoolmitra/database/schema";
import { eq, and, inArray, isNull } from "drizzle-orm";
import { normalizeRoomCode } from "./roomsService";

export interface ScheduleConflictCheckParams {
  schoolId: string;
  scheduleId?: string | undefined;
  examId: string;
  classId: string;
  subjectId: string;
  examDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM or HH:MM:SS
  durationMinutes: number;
  roomId?: string | null | undefined;
  roomNumber?: string | null | undefined;
  invigilatorId?: string | null | undefined;
}

export interface ConflictDetails {
  type: "ROOM" | "INVIGILATOR" | "CLASS";
  severity: "ERROR" | "WARNING";
  message: string;
  conflictingEntityId?: string | undefined;
  conflictingEntityName?: string | undefined;
}

export interface ScheduleConflictCheckResult {
  hasConflict: boolean;
  canOverride: boolean;
  conflicts: ConflictDetails[];
}

export interface InvigilatorAvailability {
  userId: string;
  name: string;
  email: string;
  status: "FULLY_AVAILABLE" | "AVAILABLE_WITH_LATER_PERIODS" | "CONFLICTED";
  conflictReason?: string | undefined;
  periodsToday: number;
}

export function timeStringToMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const parts = timeStr.trim().split(":");
  const hours = parseInt(parts[0] || "0", 10);
  const minutes = parseInt(parts[1] || "0", 10);
  return hours * 60 + minutes;
}

export function intervalsOverlap(
  startA: number,
  endA: number,
  startB: number,
  endB: number,
): boolean {
  return startA < endB && startB < endA;
}

export type TimetableDayOfWeek =
  | "MONDAY"
  | "TUESDAY"
  | "WEDNESDAY"
  | "THURSDAY"
  | "FRIDAY"
  | "SATURDAY";

export function getDayOfWeek(dateStr: string): TimetableDayOfWeek | null {
  // Use noon UTC to avoid date shifting in any timezone
  const d = new Date(`${dateStr}T12:00:00Z`);
  const dayIndex = d.getUTCDay(); // 0 = Sunday, 1 = Monday ... 6 = Saturday
  if (dayIndex === 0) return null; // Sunday has no timetable periods
  const dayNames: TimetableDayOfWeek[] = [
    "MONDAY",
    "TUESDAY",
    "WEDNESDAY",
    "THURSDAY",
    "FRIDAY",
    "SATURDAY",
  ];
  return dayNames[dayIndex - 1] ?? null;
}

/**
 * Checks for room, invigilator, and class timetable clashes across exams and regular periods.
 * S11 Layer 5: Timetable-Aware Scheduling & Clash Detection.
 */
export async function checkScheduleConflicts(
  params: ScheduleConflictCheckParams,
): Promise<ScheduleConflictCheckResult> {
  const {
    schoolId,
    scheduleId,
    examDate,
    startTime,
    durationMinutes,
    roomId,
    roomNumber,
    invigilatorId,
    classId,
  } = params;

  return await withTenant(schoolId, async (scopedDb) => {
    const conflicts: ConflictDetails[] = [];
    const examStartMin = timeStringToMinutes(startTime);
    const examEndMin = examStartMin + durationMinutes;
    const dayOfWeek = getDayOfWeek(examDate);

    // 1. Room Conflict Check (resolve via roomId first, falling back to canonicalized roomNumber)
    let resolvedRoomId: string | null = roomId ?? null;
    let resolvedCanonicalCode: string | null = roomNumber?.trim()
      ? normalizeRoomCode(roomNumber)
      : null;
    let roomDisplayLabel = roomNumber?.trim() || "";

    const hasRoomsQuery = typeof (scopedDb.query as any)?.rooms?.findFirst === "function";

    if (resolvedRoomId && hasRoomsQuery) {
      const roomRow = await scopedDb.query.rooms.findFirst({
        where: and(
          eq(rooms.id, resolvedRoomId),
          eq(rooms.schoolId, schoolId),
          isNull(rooms.deletedAt),
        ),
      });
      if (!roomRow) {
        conflicts.push({
          type: "ROOM",
          severity: "ERROR",
          message: "Selected room does not exist or belongs to another school.",
          conflictingEntityId: resolvedRoomId,
        });
      } else {
        resolvedCanonicalCode = normalizeRoomCode(roomRow.code);
        roomDisplayLabel = roomRow.code;
      }
    } else if (!resolvedRoomId && resolvedCanonicalCode && hasRoomsQuery) {
      const roomRow = await scopedDb.query.rooms.findFirst({
        where: and(
          eq(rooms.schoolId, schoolId),
          eq(rooms.code, resolvedCanonicalCode),
          isNull(rooms.deletedAt),
        ),
      });
      if (roomRow) {
        resolvedRoomId = roomRow.id;
        roomDisplayLabel = roomRow.code;
      }
    }

    const matchesTargetRoom = (other: {
      roomId?: string | null | undefined;
      roomNumber?: string | null | undefined;
    }): boolean => {
      if (resolvedRoomId && other.roomId) {
        return other.roomId === resolvedRoomId;
      }
      if (resolvedCanonicalCode && other.roomNumber?.trim()) {
        return normalizeRoomCode(other.roomNumber) === resolvedCanonicalCode;
      }
      return false;
    };

    if (resolvedRoomId || resolvedCanonicalCode) {
      // 1a. Other exam papers in the same room on the same date
      const dateExamSchedules = await scopedDb.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.schoolId, schoolId),
          eq(examSchedules.examDate, examDate),
        ),
        with: {
          subject: true,
          class: true,
        },
      });

      for (const other of dateExamSchedules) {
        if (other.id === scheduleId) continue;
        if (!matchesTargetRoom(other)) continue;

        const otherStart = timeStringToMinutes(other.startTime);
        const otherEnd = otherStart + other.durationMinutes;

        if (intervalsOverlap(examStartMin, examEndMin, otherStart, otherEnd)) {
          const label = roomDisplayLabel || other.roomNumber || "Room";
          conflicts.push({
            type: "ROOM",
            severity: "ERROR",
            message: `Room "${label}" is already booked for ${other.subject?.name || "another examination"} (${other.class?.displayName || "Class"}) from ${other.startTime} (${other.durationMinutes}m).`,
            conflictingEntityId: other.id,
            conflictingEntityName: label,
          });
        }
      }

      // 1a-bis. Multi-room WP4 exam_room_allocations on the same date
      if (
        resolvedRoomId &&
        typeof (scopedDb.query as any)?.examRoomAllocations?.findMany === "function"
      ) {
        const roomAllocs = await scopedDb.query.examRoomAllocations.findMany({
          where: and(
            eq(examRoomAllocations.schoolId, schoolId),
            eq(examRoomAllocations.roomId, resolvedRoomId),
            eq(examRoomAllocations.isCurrent, true),
          ),
          with: {
            schedule: {
              with: {
                subject: true,
                class: true,
              },
            },
          },
        });

        for (const alloc of roomAllocs) {
          const sched = alloc.schedule;
          if (!sched || sched.id === scheduleId || sched.examDate !== examDate) {
            continue;
          }
          const otherStart = timeStringToMinutes(sched.startTime);
          const otherEnd = otherStart + sched.durationMinutes;
          if (intervalsOverlap(examStartMin, examEndMin, otherStart, otherEnd)) {
            const label = roomDisplayLabel || "Room";
            conflicts.push({
              type: "ROOM",
              severity: "ERROR",
              message: `Room "${label}" already has exam seating allocated for ${sched.subject?.name || "another paper"} (${sched.class?.displayName || "Class"}) from ${sched.startTime} (${sched.durationMinutes}m).`,
              conflictingEntityId: alloc.id,
              conflictingEntityName: label,
            });
          }
        }
      }

      // 1b. Regular timetable periods using this room on this day of week
      if (dayOfWeek !== null) {
        const dayPeriods = await scopedDb.query.timetablePeriods.findMany({
          where: and(
            eq(timetablePeriods.schoolId, schoolId),
            eq(timetablePeriods.dayOfWeek, dayOfWeek),
            eq(timetablePeriods.isActive, true),
          ),
          with: {
            subject: true,
          },
        });

        for (const period of dayPeriods) {
          if (!matchesTargetRoom(period)) continue;

          const periodStart = timeStringToMinutes(period.startTime);
          const periodEnd = timeStringToMinutes(period.endTime);

          if (intervalsOverlap(examStartMin, examEndMin, periodStart, periodEnd)) {
            const label = roomDisplayLabel || period.roomNumber || "Room";
            conflicts.push({
              type: "ROOM",
              severity: "ERROR",
              message: `Room "${label}" is occupied by regular class timetable (Period ${period.periodNumber}, ${period.subject?.name || "Subject"}) from ${period.startTime} to ${period.endTime}.`,
              conflictingEntityId: period.id,
              conflictingEntityName: label,
            });
          }
        }
      }
    }

    // 2. Invigilator Conflict Check
    if (invigilatorId) {
      // 2a. Invigilating another exam paper on this date
      const invigilatorSchedules = await scopedDb.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.schoolId, schoolId),
          eq(examSchedules.examDate, examDate),
          eq(examSchedules.invigilatorId, invigilatorId),
        ),
        with: {
          subject: true,
        },
      });

      for (const other of invigilatorSchedules) {
        if (other.id === scheduleId) continue;
        const otherStart = timeStringToMinutes(other.startTime);
        const otherEnd = otherStart + other.durationMinutes;

        if (intervalsOverlap(examStartMin, examEndMin, otherStart, otherEnd)) {
          conflicts.push({
            type: "INVIGILATOR",
            severity: "ERROR",
            message: `Selected invigilator is already assigned to invigilate ${other.subject?.name || "another paper"} from ${other.startTime} (${other.durationMinutes}m).`,
            conflictingEntityId: other.id,
          });
        }
      }

      // 2a-bis. Invigilator duties via WP4 exam_room_invigilators on this date
      if (
        typeof (scopedDb.query as any)?.examRoomInvigilators?.findMany ===
        "function"
      ) {
        const roomDuties = await scopedDb.query.examRoomInvigilators.findMany({
          where: and(
            eq(examRoomInvigilators.schoolId, schoolId),
            eq(examRoomInvigilators.userId, invigilatorId),
          ),
          with: {
            allocation: {
              with: {
                schedule: {
                  with: { subject: true },
                },
              },
            },
          },
        });

        for (const duty of roomDuties) {
          const alloc = duty.allocation;
          const sched = alloc?.schedule;
          if (
            !alloc?.isCurrent ||
            !sched ||
            sched.id === scheduleId ||
            sched.examDate !== examDate
          ) {
            continue;
          }
          const otherStart = timeStringToMinutes(sched.startTime);
          const otherEnd = otherStart + sched.durationMinutes;
          if (intervalsOverlap(examStartMin, examEndMin, otherStart, otherEnd)) {
            conflicts.push({
              type: "INVIGILATOR",
              severity: "ERROR",
              message: `Selected invigilator already has ${duty.role} duty for ${sched.subject?.name || "another paper"} from ${sched.startTime} (${sched.durationMinutes}m).`,
              conflictingEntityId: alloc.id,
            });
          }
        }
      }

      // 2b. Teaching regular timetable periods on this day
      if (dayOfWeek !== null) {
        const teacherPeriods = await scopedDb.query.timetablePeriods.findMany({
          where: and(
            eq(timetablePeriods.schoolId, schoolId),
            eq(timetablePeriods.dayOfWeek, dayOfWeek),
            eq(timetablePeriods.teacherId, invigilatorId),
            eq(timetablePeriods.isActive, true),
          ),
        });

        // Check if any of these periods were substituted away on this date
        const periodIds = teacherPeriods.map((p) => p.id);
        const substitutedAwayIds = new Set<string>();
        if (periodIds.length > 0) {
          const awaySubstitutions = await scopedDb.query.timetableSubstitutions.findMany({
            where: and(
              eq(timetableSubstitutions.schoolId, schoolId),
              eq(timetableSubstitutions.date, examDate),
              eq(timetableSubstitutions.originalTeacherId, invigilatorId),
              eq(timetableSubstitutions.status, "CONFIRMED"),
              inArray(timetableSubstitutions.timetablePeriodId, periodIds),
            ),
            columns: { timetablePeriodId: true },
          });
          for (const s of awaySubstitutions) {
            substitutedAwayIds.add(s.timetablePeriodId);
          }
        }

        for (const period of teacherPeriods) {
          if (substitutedAwayIds.has(period.id)) continue; // Substituted away

          const periodStart = timeStringToMinutes(period.startTime);
          const periodEnd = timeStringToMinutes(period.endTime);

          if (intervalsOverlap(examStartMin, examEndMin, periodStart, periodEnd)) {
            conflicts.push({
              type: "INVIGILATOR",
              severity: "ERROR",
              message: `Invigilator is scheduled to teach Period ${period.periodNumber} from ${period.startTime} to ${period.endTime}.`,
              conflictingEntityId: period.id,
            });
          }
        }
      }

      // Also check if teacher was assigned as substitute for another class today
      const assignedSubstitutions = await scopedDb.query.timetableSubstitutions.findMany({
        where: and(
          eq(timetableSubstitutions.schoolId, schoolId),
          eq(timetableSubstitutions.date, examDate),
          eq(timetableSubstitutions.substituteTeacherId, invigilatorId),
          eq(timetableSubstitutions.status, "CONFIRMED"),
        ),
        with: {
          timetablePeriod: true,
        },
      });

      for (const sub of assignedSubstitutions) {
        if (!sub.timetablePeriod) continue;
        const subStart = timeStringToMinutes(sub.timetablePeriod.startTime);
        const subEnd = timeStringToMinutes(sub.timetablePeriod.endTime);

        if (intervalsOverlap(examStartMin, examEndMin, subStart, subEnd)) {
          conflicts.push({
            type: "INVIGILATOR",
            severity: "ERROR",
            message: `Invigilator has a substitute teaching duty for Period ${sub.timetablePeriod.periodNumber} from ${sub.timetablePeriod.startTime} to ${sub.timetablePeriod.endTime}.`,
            conflictingEntityId: sub.id,
          });
        }
      }
    }

    // 3. Class Conflict Check (Same class with overlapping paper on the same date)
    const classSchedules = await scopedDb.query.examSchedules.findMany({
      where: and(
        eq(examSchedules.schoolId, schoolId),
        eq(examSchedules.examDate, examDate),
        eq(examSchedules.classId, classId),
      ),
      with: {
        subject: true,
      },
    });

    for (const other of classSchedules) {
      if (other.id === scheduleId) continue;
      const otherStart = timeStringToMinutes(other.startTime);
      const otherEnd = otherStart + other.durationMinutes;

      if (intervalsOverlap(examStartMin, examEndMin, otherStart, otherEnd)) {
        conflicts.push({
          type: "CLASS",
          severity: "ERROR",
          message: `This class already has another examination paper (${other.subject?.name || "Exam"}) scheduled from ${other.startTime} (${other.durationMinutes}m).`,
          conflictingEntityId: other.id,
        });
      }
    }

    return {
      hasConflict: conflicts.length > 0,
      canOverride: true, // evaluated by caller with actor permissions
      conflicts,
    };
  });
}

/**
 * Returns available invigilators ranked by availability status:
 * 1. FULLY_AVAILABLE
 * 2. AVAILABLE_WITH_LATER_PERIODS
 * 3. CONFLICTED
 */
export async function getAvailableInvigilators(
  schoolId: string,
  examDate: string,
  startTime: string,
  durationMinutes: number,
): Promise<InvigilatorAvailability[]> {
  return await withTenant(schoolId, async (scopedDb) => {
    const examStartMin = timeStringToMinutes(startTime);
    const examEndMin = examStartMin + durationMinutes;
    const dayOfWeek = getDayOfWeek(examDate);

    // 1. Fetch all teachers in this school
    const teacherRoles = await scopedDb.query.roles.findMany({
      where: and(eq(roles.schoolId, schoolId), eq(roles.name, "TEACHER")),
      columns: { id: true },
    });
    const teacherRoleIds = teacherRoles.map((r) => r.id);

    if (teacherRoleIds.length === 0) {
      return [];
    }

    const teacherUserRoles = await scopedDb.query.userRoles.findMany({
      where: and(
        eq(userRoles.schoolId, schoolId),
        inArray(userRoles.roleId, teacherRoleIds),
      ),
      columns: { userId: true },
    });

    const teacherUserIds = Array.from(new Set(teacherUserRoles.map((ur) => ur.userId)));
    if (teacherUserIds.length === 0) {
      return [];
    }

    const teacherUsers = await scopedDb.query.users.findMany({
      where: and(
        eq(users.schoolId, schoolId),
        eq(users.isActive, true),
        inArray(users.id, teacherUserIds),
      ),
      columns: { id: true, email: true },
    });

    const staffList = await scopedDb.query.staff.findMany({
      where: and(
        eq(staff.schoolId, schoolId),
        inArray(staff.userId, teacherUserIds),
      ),
      columns: { userId: true, employeeCode: true },
    });
    const staffByUserId = new Map(staffList.map((s) => [s.userId, s]));

    const results: InvigilatorAvailability[] = [];

    for (const tUser of teacherUsers) {
      const userId = tUser.id;
      const staffMember = staffByUserId.get(userId);
      const teacherName = staffMember?.employeeCode
        ? `Teacher (${staffMember.employeeCode})`
        : tUser.email.split("@")[0] || "Teacher";

      // Check exam conflicts
      const overlappingExam = await scopedDb.query.examSchedules.findFirst({
        where: and(
          eq(examSchedules.schoolId, schoolId),
          eq(examSchedules.examDate, examDate),
          eq(examSchedules.invigilatorId, userId),
        ),
        with: { subject: true },
      });

      if (overlappingExam) {
        const oStart = timeStringToMinutes(overlappingExam.startTime);
        const oEnd = oStart + overlappingExam.durationMinutes;
        if (intervalsOverlap(examStartMin, examEndMin, oStart, oEnd)) {
          results.push({
            userId,
            name: teacherName,
            email: tUser.email,
            status: "CONFLICTED",
            conflictReason: `Invigilating ${overlappingExam.subject?.name || "Exam"} (${overlappingExam.startTime})`,
            periodsToday: 0,
          });
          continue;
        }
      }

      // Check timetable periods on this day
      const dayPeriods =
        dayOfWeek !== null
          ? await scopedDb.query.timetablePeriods.findMany({
              where: and(
                eq(timetablePeriods.schoolId, schoolId),
                eq(timetablePeriods.dayOfWeek, dayOfWeek),
                eq(timetablePeriods.teacherId, userId),
                eq(timetablePeriods.isActive, true),
              ),
            })
          : [];

      let hasOverlap = false;
      let hasLater = false;
      let overlapReason = "";

      for (const p of dayPeriods) {
        const pStart = timeStringToMinutes(p.startTime);
        const pEnd = timeStringToMinutes(p.endTime);

        if (intervalsOverlap(examStartMin, examEndMin, pStart, pEnd)) {
          hasOverlap = true;
          overlapReason = `Teaching Period ${p.periodNumber} (${p.startTime} - ${p.endTime})`;
          break;
        }
        if (pStart >= examEndMin) {
          hasLater = true;
        }
      }

      if (hasOverlap) {
        results.push({
          userId,
          name: teacherName,
          email: tUser.email,
          status: "CONFLICTED",
          conflictReason: overlapReason,
          periodsToday: dayPeriods.length,
        });
      } else if (hasLater) {
        results.push({
          userId,
          name: teacherName,
          email: tUser.email,
          status: "AVAILABLE_WITH_LATER_PERIODS",
          periodsToday: dayPeriods.length,
        });
      } else {
        results.push({
          userId,
          name: teacherName,
          email: tUser.email,
          status: "FULLY_AVAILABLE",
          periodsToday: dayPeriods.length,
        });
      }
    }

    // Rank: FULLY_AVAILABLE (0) < AVAILABLE_WITH_LATER_PERIODS (1) < CONFLICTED (2)
    const rank = {
      FULLY_AVAILABLE: 0,
      AVAILABLE_WITH_LATER_PERIODS: 1,
      CONFLICTED: 2,
    };

    return results.sort((a, b) => rank[a.status] - rank[b.status]);
  });
}

export interface SeatingRoomConflictParams {
  schoolId: string;
  scheduleId: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  roomIds: string[];
  invigilatorIds?: string[] | undefined;
}

/**
 * Checks multi-room & multi-invigilator conflicts for WP4 exam seating allocation.
 * Evaluates overlapping exam schedules, existing active room allocations, regular timetable periods,
 * and invigilator assignments across schedules/substitutions.
 */
export async function checkSeatingRoomConflicts(
  params: SeatingRoomConflictParams,
): Promise<{ hasConflict: boolean; conflicts: ConflictDetails[] }> {
  const {
    schoolId,
    scheduleId,
    examDate,
    startTime,
    durationMinutes,
    roomIds,
    invigilatorIds = [],
  } = params;

  return await withTenant(schoolId, async (scopedDb) => {
    const conflicts: ConflictDetails[] = [];
    const examStartMin = timeStringToMinutes(startTime);
    const examEndMin = examStartMin + durationMinutes;
    const dayOfWeek = getDayOfWeek(examDate);

    const uniqueRoomIds = Array.from(new Set(roomIds));
    const uniqueInvigilatorIds = Array.from(new Set(invigilatorIds));

    if (uniqueRoomIds.length > 0) {
      const roomRows = await scopedDb.query.rooms.findMany({
        where: and(
          eq(rooms.schoolId, schoolId),
          inArray(rooms.id, uniqueRoomIds),
          isNull(rooms.deletedAt),
        ),
      });
      const roomMap = new Map(roomRows.map((r) => [r.id, r]));

      for (const rId of uniqueRoomIds) {
        if (!roomMap.has(rId)) {
          conflicts.push({
            type: "ROOM",
            severity: "ERROR",
            message: "Selected room does not exist or belongs to another school.",
            conflictingEntityId: rId,
          });
        }
      }

      // 1. Overlapping examSchedules on examDate using same roomId or roomNumber code
      const dateSchedules = await scopedDb.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.schoolId, schoolId),
          eq(examSchedules.examDate, examDate),
        ),
        with: { subject: true, class: true },
      });

      for (const other of dateSchedules) {
        if (other.id === scheduleId) continue;
        const otherStart = timeStringToMinutes(other.startTime);
        const otherEnd = otherStart + other.durationMinutes;
        if (!intervalsOverlap(examStartMin, examEndMin, otherStart, otherEnd)) {
          continue;
        }
        const matchedRoom = roomRows.find(
          (r) =>
            r.id === other.roomId ||
            (other.roomNumber &&
              normalizeRoomCode(other.roomNumber) === normalizeRoomCode(r.code)),
        );
        if (matchedRoom) {
          conflicts.push({
            type: "ROOM",
            severity: "ERROR",
            message: `Room "${matchedRoom.code}" is occupied by exam paper ${other.subject?.name || "Exam"} (${other.class?.displayName || "Class"}) at ${other.startTime}.`,
            conflictingEntityId: matchedRoom.id,
            conflictingEntityName: matchedRoom.code,
          });
        }
      }

      // 2. Overlapping current examRoomAllocations on the same examDate
      const existingAllocs = await scopedDb.query.examRoomAllocations.findMany({
        where: and(
          eq(examRoomAllocations.schoolId, schoolId),
          inArray(examRoomAllocations.roomId, uniqueRoomIds),
          eq(examRoomAllocations.isCurrent, true),
        ),
        with: {
          schedule: { with: { subject: true, class: true } },
        },
      });

      for (const alloc of existingAllocs) {
        const sched = alloc.schedule;
        if (!sched || sched.id === scheduleId || sched.examDate !== examDate) {
          continue;
        }
        const otherStart = timeStringToMinutes(sched.startTime);
        const otherEnd = otherStart + sched.durationMinutes;
        if (intervalsOverlap(examStartMin, examEndMin, otherStart, otherEnd)) {
          const roomLabel = roomMap.get(alloc.roomId)?.code ?? alloc.roomId;
          conflicts.push({
            type: "ROOM",
            severity: "ERROR",
            message: `Room "${roomLabel}" is already allocated to ${sched.subject?.name || "another paper"} (${sched.class?.displayName || "Class"}) from ${sched.startTime}.`,
            conflictingEntityId: alloc.roomId,
            conflictingEntityName: roomLabel,
          });
        }
      }

      // 3. Regular timetable periods in those rooms on this day of week
      if (dayOfWeek !== null) {
        const dayPeriods = await scopedDb.query.timetablePeriods.findMany({
          where: and(
            eq(timetablePeriods.schoolId, schoolId),
            eq(timetablePeriods.dayOfWeek, dayOfWeek),
            eq(timetablePeriods.isActive, true),
          ),
          with: { subject: true },
        });
        for (const period of dayPeriods) {
          const matchedRoom = roomRows.find(
            (r) =>
              r.id === period.roomId ||
              (period.roomNumber &&
                normalizeRoomCode(period.roomNumber) === normalizeRoomCode(r.code)),
          );
          if (!matchedRoom) continue;
          const pStart = timeStringToMinutes(period.startTime);
          const pEnd = timeStringToMinutes(period.endTime);
          if (intervalsOverlap(examStartMin, examEndMin, pStart, pEnd)) {
            conflicts.push({
              type: "ROOM",
              severity: "ERROR",
              message: `Room "${matchedRoom.code}" has regular class Period ${period.periodNumber} (${period.subject?.name || "Subject"}) from ${period.startTime} to ${period.endTime}.`,
              conflictingEntityId: matchedRoom.id,
              conflictingEntityName: matchedRoom.code,
            });
          }
        }
      }
    }

    // 4. Invigilator conflict checks across schedules, room duties, and timetable periods
    if (uniqueInvigilatorIds.length > 0) {
      const dateInvScheds = await scopedDb.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.schoolId, schoolId),
          eq(examSchedules.examDate, examDate),
          inArray(examSchedules.invigilatorId, uniqueInvigilatorIds),
        ),
        with: { subject: true },
      });

      for (const s of dateInvScheds) {
        if (s.id === scheduleId || !s.invigilatorId) continue;
        const sStart = timeStringToMinutes(s.startTime);
        const sEnd = sStart + s.durationMinutes;
        if (intervalsOverlap(examStartMin, examEndMin, sStart, sEnd)) {
          conflicts.push({
            type: "INVIGILATOR",
            severity: "ERROR",
            message: `Invigilator already assigned to ${s.subject?.name || "exam"} at ${s.startTime}.`,
            conflictingEntityId: s.invigilatorId,
          });
        }
      }

      const existingDuties = await scopedDb.query.examRoomInvigilators.findMany({
        where: and(
          eq(examRoomInvigilators.schoolId, schoolId),
          inArray(examRoomInvigilators.userId, uniqueInvigilatorIds),
        ),
        with: {
          allocation: {
            with: { schedule: { with: { subject: true } } },
          },
        },
      });

      for (const duty of existingDuties) {
        const alloc = duty.allocation;
        const sched = alloc?.schedule;
        if (
          !alloc?.isCurrent ||
          !sched ||
          sched.id === scheduleId ||
          sched.examDate !== examDate
        ) {
          continue;
        }
        const sStart = timeStringToMinutes(sched.startTime);
        const sEnd = sStart + sched.durationMinutes;
        if (intervalsOverlap(examStartMin, examEndMin, sStart, sEnd)) {
          conflicts.push({
            type: "INVIGILATOR",
            severity: "ERROR",
            message: `Invigilator already holds ${duty.role} room duty for ${sched.subject?.name || "exam"} at ${sched.startTime}.`,
            conflictingEntityId: duty.userId,
          });
        }
      }

      if (dayOfWeek !== null) {
        const teacherPeriods = await scopedDb.query.timetablePeriods.findMany({
          where: and(
            eq(timetablePeriods.schoolId, schoolId),
            eq(timetablePeriods.dayOfWeek, dayOfWeek),
            inArray(timetablePeriods.teacherId, uniqueInvigilatorIds),
            eq(timetablePeriods.isActive, true),
          ),
        });
        const periodIds = teacherPeriods.map((p) => p.id);
        const substitutedAwayByTeacher = new Set<string>();
        if (periodIds.length > 0) {
          const awaySubs = await scopedDb.query.timetableSubstitutions.findMany({
            where: and(
              eq(timetableSubstitutions.schoolId, schoolId),
              eq(timetableSubstitutions.date, examDate),
              inArray(timetableSubstitutions.originalTeacherId, uniqueInvigilatorIds),
              eq(timetableSubstitutions.status, "CONFIRMED"),
              inArray(timetableSubstitutions.timetablePeriodId, periodIds),
            ),
          });
          for (const s of awaySubs) {
            substitutedAwayByTeacher.add(`${s.timetablePeriodId}:${s.originalTeacherId}`);
          }
        }
        for (const period of teacherPeriods) {
          if (!period.teacherId) continue;
          if (substitutedAwayByTeacher.has(`${period.id}:${period.teacherId}`)) {
            continue;
          }
          const pStart = timeStringToMinutes(period.startTime);
          const pEnd = timeStringToMinutes(period.endTime);
          if (intervalsOverlap(examStartMin, examEndMin, pStart, pEnd)) {
            conflicts.push({
              type: "INVIGILATOR",
              severity: "ERROR",
              message: `Invigilator is scheduled to teach Period ${period.periodNumber} (${period.startTime} - ${period.endTime}).`,
              conflictingEntityId: period.teacherId,
            });
          }
        }
      }

      const assignedSubs = await scopedDb.query.timetableSubstitutions.findMany({
        where: and(
          eq(timetableSubstitutions.schoolId, schoolId),
          eq(timetableSubstitutions.date, examDate),
          inArray(timetableSubstitutions.substituteTeacherId, uniqueInvigilatorIds),
          eq(timetableSubstitutions.status, "CONFIRMED"),
        ),
        with: { timetablePeriod: true },
      });
      for (const sub of assignedSubs) {
        if (!sub.timetablePeriod || !sub.substituteTeacherId) continue;
        const pStart = timeStringToMinutes(sub.timetablePeriod.startTime);
        const pEnd = timeStringToMinutes(sub.timetablePeriod.endTime);
        if (intervalsOverlap(examStartMin, examEndMin, pStart, pEnd)) {
          conflicts.push({
            type: "INVIGILATOR",
            severity: "ERROR",
            message: `Invigilator has substitute teaching duty for Period ${sub.timetablePeriod.periodNumber} (${sub.timetablePeriod.startTime} - ${sub.timetablePeriod.endTime}).`,
            conflictingEntityId: sub.substituteTeacherId,
          });
        }
      }
    }

    return {
      hasConflict: conflicts.length > 0,
      conflicts,
    };
  });
}
