import { db } from "@schoolmitra/database";
import {
  exams,
  examSchedules,
  examRoomAllocations,
  examRoomInvigilators,
  examSeatings,
  examAdmitCardSettings,
  examAdmitCardHolds,
  rooms,
  timetablePeriods,
  students,
  studentMedicalRecords,
  classes,
  sections,
  users,
  auditLogs,
  domainEvents,
  type ExamInvigilatorRole,
} from "@schoolmitra/database/schema";
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { resolveGradeToken } from "@schoolmitra/validators";
import { withTenant, type TenantTransaction } from "./tenant";
import { decryptData } from "./encryption";
import { normalizeRoomCode } from "./roomsService";
import {
  checkSeatingRoomConflicts,
  intervalsOverlap,
  timeStringToMinutes,
  getDayOfWeek,
} from "./timetableClashEngine";

export type SeatingErrorCode =
  | "EXAM_NOT_FOUND"
  | "SCHEDULE_NOT_FOUND"
  | "INVALID_ROOMS"
  | "SEATING_ROOM_CONFLICT"
  | "ROOM_CAPACITY_EXCEEDED"
  | "INSUFFICIENT_ACCESSIBLE_CAPACITY"
  | "PUBLISHED_SEATING_EXISTS"
  | "SEATING_NOT_FOUND"
  | "SEATING_NOT_PUBLISHED";

export class SeatingError extends Error {
  public readonly code: SeatingErrorCode;
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(
    code: SeatingErrorCode,
    message: string,
    statusCode = 400,
    details?: unknown,
  ) {
    super(message);
    this.name = "SeatingError";
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export interface RoomProposalItem {
  roomId: string;
  code: string;
  name: string;
  building: string | null;
  floor: number | null;
  capacity: number;
  isWheelchairAccessible: boolean;
  isAccessible: boolean;
  roomType: string;
  hasConflict: boolean;
  conflictReasons: string[];
  recommended: boolean;
}

export interface SeatingProposalResult {
  examId: string;
  scheduleId: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  classId: string;
  className: string;
  totalActiveStudents: number;
  heldStudentsCount: number;
  cwsnCount: number;
  scribeCount: number;
  accessibleSeatsRequired: number;
  totalSeatsAvailable: number;
  accessibleSeatsAvailable: number;
  hasSufficientAccessibleCapacity: boolean;
  hasSufficientTotalCapacity: boolean;
  proposedRooms: RoomProposalItem[];
}

export interface SeatingStrategyOptions {
  interleaveSections?: boolean | undefined;
  cwsnGroundFloorFirst?: boolean | undefined;
  separateRoomForScribe?: boolean | undefined;
  colsPerRow?: number | undefined;
  sortBy?: "ROLL_NUMBER" | "ADMISSION_NUMBER" | "NAME" | undefined;
}

export interface RoomAssignmentInput {
  roomId: string;
  capacityOverride?: number | null | undefined;
  invigilators?: { userId: string; role: ExamInvigilatorRole }[] | undefined;
  invigilatorIds?: string[] | undefined;
}

export interface AllocateSeatingParams {
  schoolId: string;
  examId: string;
  scheduleId: string;
  roomAssignments: RoomAssignmentInput[];
  strategy?: SeatingStrategyOptions | undefined;
  excludeHeldStudents?: boolean | undefined;
  confirmRegenerate?: boolean | undefined;
  actor: {
    userId: string;
    email?: string | null | undefined;
    role: string;
  };
  auditCtx?: {
    ipAddress?: string | undefined;
    userAgent?: string | undefined;
  };
}

interface ParsedCwsnNeed {
  requiresAccessibleSeat: boolean;
  needsScribe: boolean;
  compensatoryPerHourMinutes: number;
  operationalNote: string | null;
}

const ACCESSIBLE_MEDICAL_KEYWORDS = [
  "wheelchair",
  "orthop",
  "locomotor",
  "mobility",
  "cerebral",
  "blind",
  "visual",
  "low vision",
  "scribe",
  "dyslex",
  "learning",
  "benchmark",
  "cwsn",
  "autis",
  "hearing",
];

function decryptClinicalMedicalSummary(encryptedVal: string | null): string | null {
  if (!encryptedVal) return null;
  const decrypted = decryptData(encryptedVal);
  if (decrypted) return decrypted;
  // Support plaintext fallback only if fixture stores unencrypted JSON string
  if (!encryptedVal.includes(":")) return encryptedVal;
  return null;
}

/**
 * Resolves purely operational CWSN exam accommodations from student operational flags
 * and encrypted `student_medical_records.disabilities_encrypted`.
 * Clinical impairment codes & exact disability percentages never leave this scope into plaintext grids.
 */
function resolveOperationalCwsnNeed(params: {
  isCwsn: boolean;
  cwsnNeedsScribe: boolean;
  cwsnCompensatoryMinutesPerHour: number;
  medicalEncrypted: string | null;
}): ParsedCwsnNeed {
  const medicalRaw = decryptClinicalMedicalSummary(params.medicalEncrypted);
  let medicalRequestsScribe = false;
  let medicalRequestsAccessible = false;
  let medicalCompensatory = false;

  if (medicalRaw) {
    const trimmed = medicalRaw.trim();
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        if (parsed.needsScribe === true || parsed.scribeRequired === true) {
          medicalRequestsScribe = true;
        }
        if (
          parsed.needsGroundFloor === true ||
          parsed.wheelchair === true ||
          parsed.mobilityImpaired === true ||
          parsed.requiresAccessibleSeat === true ||
          (typeof parsed.disabilityPercentage === "number" &&
            parsed.disabilityPercentage >= 40)
        ) {
          medicalRequestsAccessible = true;
          medicalCompensatory = true;
        }
        if (parsed.compensatoryTime === true) {
          medicalCompensatory = true;
        }
      } catch {
        // Fallback to keyword detection below
      }
    }
    const lower = trimmed.toLowerCase();
    if (lower.includes("scribe") || lower.includes("writer")) {
      medicalRequestsScribe = true;
    }
    if (ACCESSIBLE_MEDICAL_KEYWORDS.some((kw) => lower.includes(kw))) {
      medicalRequestsAccessible = true;
      medicalCompensatory = true;
    }
  }

  const needsScribe = params.cwsnNeedsScribe || medicalRequestsScribe;
  const requiresAccessibleSeat =
    params.isCwsn || needsScribe || medicalRequestsAccessible;

  let compensatoryPerHourMinutes = params.cwsnCompensatoryMinutesPerHour || 0;
  if (
    compensatoryPerHourMinutes <= 0 &&
    (params.isCwsn || needsScribe || medicalCompensatory)
  ) {
    compensatoryPerHourMinutes = 20; // RPwD / CBSE standard 20 min/hr
  }

  if (!requiresAccessibleSeat && compensatoryPerHourMinutes <= 0) {
    return {
      requiresAccessibleSeat: false,
      needsScribe: false,
      compensatoryPerHourMinutes: 0,
      operationalNote: null,
    };
  }

  const notes: string[] = [];
  if (requiresAccessibleSeat) {
    notes.push("Ground-floor / wheelchair-accessible front-row seat");
  }
  if (needsScribe) {
    notes.push("Scribe / amanuensis assistance authorized");
  }
  if (compensatoryPerHourMinutes > 0) {
    notes.push(`Compensatory time +${compensatoryPerHourMinutes} min/hr`);
  }

  return {
    requiresAccessibleSeat,
    needsScribe,
    compensatoryPerHourMinutes,
    operationalNote: notes.join("; "),
  };
}

function naturalRollCompare(
  a: { rollNumber: string | null; admissionNumber: string; id: string },
  b: { rollNumber: string | null; admissionNumber: string; id: string },
): number {
  const ra = a.rollNumber?.trim() || "";
  const rb = b.rollNumber?.trim() || "";
  if (ra && !rb) return -1;
  if (!ra && rb) return 1;
  if (ra && rb) {
    const cmp = ra.localeCompare(rb, undefined, {
      numeric: true,
      sensitivity: "base",
    });
    if (cmp !== 0) return cmp;
  }
  const admCmp = a.admissionNumber.localeCompare(b.admissionNumber, undefined, {
    numeric: true,
    sensitivity: "base",
  });
  if (admCmp !== 0) return admCmp;
  return a.id.localeCompare(b.id);
}

function interleaveBySection<
  T extends { currentSectionId: string | null; sectionName: string },
>(items: T[]): T[] {
  const buckets = new Map<string, T[]>();
  const orderedKeys: string[] = [];
  for (const item of items) {
    const key = item.currentSectionId ?? "__NONE__";
    if (!buckets.has(key)) {
      buckets.set(key, []);
      orderedKeys.push(key);
    }
    buckets.get(key)!.push(item);
  }
  orderedKeys.sort((a, b) => {
    const sa = buckets.get(a)?.[0]?.sectionName ?? "";
    const sb = buckets.get(b)?.[0]?.sectionName ?? "";
    return sa.localeCompare(sb, undefined, { numeric: true });
  });

  const result: T[] = [];
  let idx = 0;
  let added = true;
  while (added) {
    added = false;
    for (const key of orderedKeys) {
      const bucket = buckets.get(key)!;
      if (idx < bucket.length) {
        result.push(bucket[idx]!);
        added = true;
      }
    }
    idx += 1;
  }
  return result;
}

function formatSafeCode(raw: string | null | undefined, fallback: string): string {
  const cleaned = (raw || "").trim().replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return cleaned || fallback;
}

function buildSeatAndTicketNumbers(params: {
  examCode: string;
  classCode: string;
  roomCode: string;
  seatSeq: number;
  colsPerRow: number;
}): { seatNumber: string; hallTicketNumber: string } {
  const zeroIdx = params.seatSeq - 1;
  const row = Math.floor(zeroIdx / params.colsPerRow) + 1;
  const colIdx = zeroIdx % params.colsPerRow;
  const colChar = String.fromCharCode(65 + colIdx);
  const cleanRoom = formatSafeCode(params.roomCode, "RM");
  return {
    seatNumber: `R${cleanRoom}-${row}${colChar}`,
    hallTicketNumber: `${params.examCode}-${params.classCode}-${cleanRoom}-${String(
      params.seatSeq,
    ).padStart(3, "0")}`,
  };
}

function isRoomAccessible(room: {
  floor: number | null;
  isWheelchairAccessible: boolean;
}): boolean {
  return room.floor === 0 || room.isWheelchairAccessible;
}

/**
 * Proposes conflict-free exam-usable rooms for a scheduled exam paper, prioritizing
 * wheelchair-accessible / ground-floor rooms when CWSN candidates exist.
 */
export async function proposeAllocation(params: {
  schoolId: string;
  examId: string;
  scheduleId: string;
}): Promise<SeatingProposalResult> {
  const { schoolId, examId, scheduleId } = params;

  return await withTenant(schoolId, async (tx) => {
    const schedule = await tx.query.examSchedules.findFirst({
      where: and(
        eq(examSchedules.id, scheduleId),
        eq(examSchedules.examId, examId),
        eq(examSchedules.schoolId, schoolId),
      ),
      with: { class: true },
    });

    if (!schedule) {
      throw new SeatingError(
        "SCHEDULE_NOT_FOUND",
        "Exam schedule not found for this exam and school.",
        404,
      );
    }

    const activeStudents = await tx.query.students.findMany({
      where: and(
        eq(students.schoolId, schoolId),
        eq(students.currentClassId, schedule.classId),
        eq(students.isActive, true),
        isNull(students.deletedAt),
        or(
          isNull(students.effectiveFromDate),
          lte(students.effectiveFromDate, schedule.examDate),
        ),
      ),
      columns: {
        id: true,
        isCwsn: true,
        cwsnNeedsScribe: true,
        cwsnCompensatoryMinutesPerHour: true,
      },
    });

    const studentIds = activeStudents.map((s) => s.id);
    const [medicalRows, holdRows, allRooms] = await Promise.all([
      studentIds.length > 0
        ? tx.query.studentMedicalRecords.findMany({
            where: and(
              eq(studentMedicalRecords.schoolId, schoolId),
              inArray(studentMedicalRecords.studentId, studentIds),
            ),
            columns: { studentId: true, disabilitiesEncrypted: true },
          })
        : Promise.resolve([]),
      studentIds.length > 0
        ? tx.query.examAdmitCardHolds.findMany({
            where: and(
              eq(examAdmitCardHolds.schoolId, schoolId),
              eq(examAdmitCardHolds.examId, examId),
              inArray(examAdmitCardHolds.studentId, studentIds),
              isNull(examAdmitCardHolds.releasedAt),
            ),
            columns: { studentId: true },
          })
        : Promise.resolve([]),
      tx.query.rooms.findMany({
        where: and(
          eq(rooms.schoolId, schoolId),
          eq(rooms.isActive, true),
          eq(rooms.isExamUsable, true),
          isNull(rooms.deletedAt),
        ),
        orderBy: [asc(rooms.floor), desc(rooms.capacity), asc(rooms.code)],
      }),
    ]);

    const medMap = new Map(
      medicalRows.map((m) => [m.studentId, m.disabilitiesEncrypted]),
    );
    const heldStudentSet = new Set(holdRows.map((h) => h.studentId));

    let cwsnCount = 0;
    let scribeCount = 0;
    for (const s of activeStudents) {
      const need = resolveOperationalCwsnNeed({
        isCwsn: s.isCwsn,
        cwsnNeedsScribe: s.cwsnNeedsScribe,
        cwsnCompensatoryMinutesPerHour: s.cwsnCompensatoryMinutesPerHour,
        medicalEncrypted: medMap.get(s.id) ?? null,
      });
      if (need.requiresAccessibleSeat) cwsnCount += 1;
      if (need.needsScribe) scribeCount += 1;
    }

    // Batch check conflicts for every exam-usable room on examDate
    const examStartMin = timeStringToMinutes(schedule.startTime);
    const examEndMin = examStartMin + schedule.durationMinutes;
    const dayOfWeek = getDayOfWeek(schedule.examDate);

    const [dateSchedules, dateAllocs, dayPeriods] = await Promise.all([
      tx.query.examSchedules.findMany({
        where: and(
          eq(examSchedules.schoolId, schoolId),
          eq(examSchedules.examDate, schedule.examDate),
        ),
        with: { subject: true },
      }),
      tx.query.examRoomAllocations.findMany({
        where: and(
          eq(examRoomAllocations.schoolId, schoolId),
          eq(examRoomAllocations.isCurrent, true),
        ),
        with: { schedule: { with: { subject: true } } },
      }),
      dayOfWeek !== null
        ? tx.query.timetablePeriods.findMany({
            where: and(
              eq(timetablePeriods.schoolId, schoolId),
              eq(timetablePeriods.dayOfWeek, dayOfWeek),
              eq(timetablePeriods.isActive, true),
            ),
            with: { subject: true },
          })
        : Promise.resolve([]),
    ]);

    const conflictsByRoom = new Map<string, string[]>();
    const addRoomConflict = (rId: string, msg: string) => {
      const list = conflictsByRoom.get(rId) ?? [];
      list.push(msg);
      conflictsByRoom.set(rId, list);
    };

    for (const r of allRooms) {
      for (const s of dateSchedules) {
        if (s.id === scheduleId) continue;
        const sStart = timeStringToMinutes(s.startTime);
        const sEnd = sStart + s.durationMinutes;
        if (!intervalsOverlap(examStartMin, examEndMin, sStart, sEnd)) continue;
        if (
          s.roomId === r.id ||
          (s.roomNumber &&
            normalizeRoomCode(s.roomNumber) === normalizeRoomCode(r.code))
        ) {
          addRoomConflict(
            r.id,
            `Booked by ${s.subject?.name || "exam"} at ${s.startTime}`,
          );
        }
      }

      for (const a of dateAllocs) {
        if (a.roomId !== r.id || !a.schedule) continue;
        if (a.schedule.id === scheduleId || a.schedule.examDate !== schedule.examDate) {
          continue;
        }
        const aStart = timeStringToMinutes(a.schedule.startTime);
        const aEnd = aStart + a.schedule.durationMinutes;
        if (intervalsOverlap(examStartMin, examEndMin, aStart, aEnd)) {
          addRoomConflict(
            r.id,
            `Allocated to ${a.schedule.subject?.name || "exam"} at ${a.schedule.startTime}`,
          );
        }
      }

      for (const p of dayPeriods) {
        if (
          p.roomId !== r.id &&
          !(p.roomNumber && normalizeRoomCode(p.roomNumber) === normalizeRoomCode(r.code))
        ) {
          continue;
        }
        const pStart = timeStringToMinutes(p.startTime);
        const pEnd = timeStringToMinutes(p.endTime);
        if (intervalsOverlap(examStartMin, examEndMin, pStart, pEnd)) {
          addRoomConflict(
            r.id,
            `Class Period ${p.periodNumber} (${p.startTime}-${p.endTime})`,
          );
        }
      }
    }

    const availableRooms = allRooms.filter((r) => !conflictsByRoom.has(r.id));
    const accessibleAvailable = availableRooms.filter(isRoomAccessible);
    const nonAccessibleAvailable = availableRooms.filter((r) => !isRoomAccessible(r));

    const recommendedIds = new Set<string>();
    let accCovered = 0;
    let totalCovered = 0;

    for (const r of accessibleAvailable) {
      if (accCovered < cwsnCount || totalCovered < activeStudents.length) {
        recommendedIds.add(r.id);
        accCovered += r.capacity;
        totalCovered += r.capacity;
      }
    }
    for (const r of nonAccessibleAvailable) {
      if (totalCovered >= activeStudents.length) break;
      recommendedIds.add(r.id);
      totalCovered += r.capacity;
    }

    const accessibleSeatsAvailable = accessibleAvailable.reduce(
      (sum, r) => sum + r.capacity,
      0,
    );
    const totalSeatsAvailable = availableRooms.reduce(
      (sum, r) => sum + r.capacity,
      0,
    );

    const proposedRooms: RoomProposalItem[] = allRooms.map((r) => {
      const conflictReasons = conflictsByRoom.get(r.id) ?? [];
      return {
        roomId: r.id,
        code: r.code,
        name: r.name,
        building: r.building ?? null,
        floor: r.floor ?? null,
        capacity: r.capacity,
        isWheelchairAccessible: r.isWheelchairAccessible,
        isAccessible: isRoomAccessible(r),
        roomType: r.roomType,
        hasConflict: conflictReasons.length > 0,
        conflictReasons,
        recommended: recommendedIds.has(r.id),
      };
    });

    return {
      examId,
      scheduleId,
      examDate: schedule.examDate,
      startTime: schedule.startTime,
      durationMinutes: schedule.durationMinutes,
      classId: schedule.classId,
      className: schedule.class?.displayName || "Class",
      totalActiveStudents: activeStudents.length,
      heldStudentsCount: heldStudentSet.size,
      cwsnCount,
      scribeCount,
      accessibleSeatsRequired: cwsnCount,
      totalSeatsAvailable,
      accessibleSeatsAvailable,
      hasSufficientAccessibleCapacity: accessibleSeatsAvailable >= cwsnCount,
      hasSufficientTotalCapacity: totalSeatsAvailable >= activeStudents.length,
      proposedRooms,
    };
  });
}

/**
 * Atomic 8-step exam room & seating allocation engine.
 * Acquires `pg_advisory_xact_lock` keyed on `(schoolId, examDate)` to prevent concurrent double-booking.
 */
export async function allocateSeating(params: AllocateSeatingParams) {
  const {
    schoolId,
    examId,
    scheduleId,
    roomAssignments,
    strategy,
    excludeHeldStudents,
    confirmRegenerate = false,
    actor,
    auditCtx,
  } = params;

  const colsPerRow = Math.max(1, Math.min(20, strategy?.colsPerRow ?? 5));
  const shouldInterleave = strategy?.interleaveSections ?? true;
  const cwsnFirst = strategy?.cwsnGroundFloorFirst ?? true;
  const separateRoomForScribe = strategy?.separateRoomForScribe ?? false;

  return await withTenant(schoolId, async (tx) => {
    const schedule = await tx.query.examSchedules.findFirst({
      where: and(
        eq(examSchedules.id, scheduleId),
        eq(examSchedules.examId, examId),
        eq(examSchedules.schoolId, schoolId),
      ),
      with: {
        class: true,
        exam: { with: { examType: true } },
      },
    });

    if (!schedule || !schedule.exam) {
      throw new SeatingError(
        "SCHEDULE_NOT_FOUND",
        "Exam schedule or parent exam not found in this school.",
        404,
      );
    }

    // Step 0: Transaction advisory lock keyed on (schoolId, examDate) so concurrent schedules cannot double-book rooms
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('seating_date'), hashtext(${`${schoolId}:${schedule.examDate}`}))`,
    );

    // Step 1: Guard against accidental overwrite of PUBLISHED seating & verify room/invigilator integrity
    const currentAllocations = await tx.query.examRoomAllocations.findMany({
      where: and(
        eq(examRoomAllocations.schoolId, schoolId),
        eq(examRoomAllocations.scheduleId, scheduleId),
      ),
    });

    const currentActiveAllocs = currentAllocations.filter((a) => a.isCurrent);
    const hasPublishedCurrent = currentActiveAllocs.some(
      (a) => a.status === "PUBLISHED",
    );
    if (hasPublishedCurrent && !confirmRegenerate) {
      throw new SeatingError(
        "PUBLISHED_SEATING_EXISTS",
        "Published seating already exists for this exam schedule. Confirm regeneration to create a new version.",
        409,
      );
    }

    const deduplicatedAssignments = new Map<string, RoomAssignmentInput>();
    for (const assign of roomAssignments) {
      deduplicatedAssignments.set(assign.roomId, assign);
    }
    const selectedRoomIds = Array.from(deduplicatedAssignments.keys());
    if (selectedRoomIds.length === 0) {
      throw new SeatingError(
        "INVALID_ROOMS",
        "At least one active, exam-usable room must be selected.",
        400,
      );
    }

    const roomRows = await tx.query.rooms.findMany({
      where: and(
        eq(rooms.schoolId, schoolId),
        inArray(rooms.id, selectedRoomIds),
        eq(rooms.isActive, true),
        eq(rooms.isExamUsable, true),
        isNull(rooms.deletedAt),
      ),
    });
    const roomMap = new Map(roomRows.map((r) => [r.id, r]));
    if (roomMap.size !== selectedRoomIds.length) {
      throw new SeatingError(
        "INVALID_ROOMS",
        "One or more selected rooms are inactive, unavailable for exams, or belong to another school.",
        400,
      );
    }

    const allInvigilatorEntries: {
      roomId: string;
      userId: string;
      role: ExamInvigilatorRole;
    }[] = [];
    for (const [rId, assign] of deduplicatedAssignments.entries()) {
      const normalized = new Map<string, ExamInvigilatorRole>();
      for (const inv of assign.invigilators ?? []) {
        normalized.set(inv.userId, inv.role);
      }
      for (const uid of assign.invigilatorIds ?? []) {
        if (!normalized.has(uid)) {
          normalized.set(uid, "ASSISTANT");
        }
      }
      for (const [uid, role] of normalized.entries()) {
        allInvigilatorEntries.push({ roomId: rId, userId: uid, role });
      }
    }

    const uniqueInvigilatorIds = Array.from(
      new Set(allInvigilatorEntries.map((i) => i.userId)),
    );
    if (uniqueInvigilatorIds.length > 0) {
      const invUsers = await tx.query.users.findMany({
        where: and(
          eq(users.schoolId, schoolId),
          inArray(users.id, uniqueInvigilatorIds),
          eq(users.isActive, true),
        ),
        columns: { id: true },
      });
      if (invUsers.length !== uniqueInvigilatorIds.length) {
        throw new SeatingError(
          "INVALID_ROOMS",
          "One or more selected invigilators do not belong to this school.",
          400,
        );
      }
    }

    const clashResult = await checkSeatingRoomConflicts({
      schoolId,
      scheduleId,
      examDate: schedule.examDate,
      startTime: schedule.startTime,
      durationMinutes: schedule.durationMinutes,
      roomIds: selectedRoomIds,
      invigilatorIds: uniqueInvigilatorIds,
    });
    if (clashResult.hasConflict) {
      throw new SeatingError(
        "SEATING_ROOM_CONFLICT",
        clashResult.conflicts.map((c) => c.message).join(" | "),
        409,
        clashResult.conflicts,
      );
    }

    // Step 2: Load active class students respecting effectiveFromDate & optional hold exclusions
    const settingsRow = await tx.query.examAdmitCardSettings.findFirst({
      where: and(
        eq(examAdmitCardSettings.schoolId, schoolId),
        eq(examAdmitCardSettings.examId, examId),
      ),
    });
    const shouldExcludeHeld =
      excludeHeldStudents ?? settingsRow?.excludeHeldFromSeating ?? false;

    const rawStudents = await tx.query.students.findMany({
      where: and(
        eq(students.schoolId, schoolId),
        eq(students.currentClassId, schedule.classId),
        eq(students.isActive, true),
        isNull(students.deletedAt),
        or(
          isNull(students.effectiveFromDate),
          lte(students.effectiveFromDate, schedule.examDate),
        ),
      ),
    });

    const studentIds = rawStudents.map((s) => s.id);
    const [sectionRows, medicalRows, activeHolds] = await Promise.all([
      tx.query.sections.findMany({
        where: and(
          eq(sections.schoolId, schoolId),
          eq(sections.classId, schedule.classId),
        ),
        columns: { id: true, name: true },
      }),
      studentIds.length > 0
        ? tx.query.studentMedicalRecords.findMany({
            where: and(
              eq(studentMedicalRecords.schoolId, schoolId),
              inArray(studentMedicalRecords.studentId, studentIds),
            ),
            columns: { studentId: true, disabilitiesEncrypted: true },
          })
        : Promise.resolve([]),
      shouldExcludeHeld && studentIds.length > 0
        ? tx.query.examAdmitCardHolds.findMany({
            where: and(
              eq(examAdmitCardHolds.schoolId, schoolId),
              eq(examAdmitCardHolds.examId, examId),
              inArray(examAdmitCardHolds.studentId, studentIds),
              isNull(examAdmitCardHolds.releasedAt),
            ),
            columns: { studentId: true },
          })
        : Promise.resolve([]),
    ]);

    const sectionNameMap = new Map(sectionRows.map((sec) => [sec.id, sec.name]));
    const heldSet = new Set(activeHolds.map((h) => h.studentId));
    const medMap = new Map(
      medicalRows.map((m) => [m.studentId, m.disabilitiesEncrypted]),
    );

    const examCode = formatSafeCode(schedule.exam.examType?.code, "EXM");
    const classCode = formatSafeCode(
      schedule.class
        ? resolveGradeToken(schedule.class.gradeLevel) || schedule.class.gradeLevel
        : "CLS",
      "CLS",
    );

    const studentsToSeat = rawStudents
      .filter((s) => !heldSet.has(s.id))
      .map((s) => {
        const need = resolveOperationalCwsnNeed({
          isCwsn: s.isCwsn,
          cwsnNeedsScribe: s.cwsnNeedsScribe,
          cwsnCompensatoryMinutesPerHour: s.cwsnCompensatoryMinutesPerHour,
          medicalEncrypted: medMap.get(s.id) ?? null,
        });
        const compMins =
          need.compensatoryPerHourMinutes > 0
            ? Math.ceil(
                (schedule.durationMinutes / 60) * need.compensatoryPerHourMinutes,
              )
            : 0;
        return {
          id: s.id,
          admissionNumber: s.admissionNumber,
          rollNumber: s.rollNumber,
          currentSectionId: s.currentSectionId,
          sectionName:
            (s.currentSectionId && sectionNameMap.get(s.currentSectionId)) ||
            "General",
          need,
          compensatoryMinutes: compMins,
        };
      });

    // Step 3: Validate accessible capacity & total capacity (fail closed)
    interface RoomSlotState {
      room: typeof roomRows[number];
      capacity: number;
      remaining: number;
      isAccessible: boolean;
      nextSeatSeq: number;
      invigilators: { userId: string; role: ExamInvigilatorRole }[];
    }

    const roomStates: RoomSlotState[] = selectedRoomIds.map((rId) => {
      const room = roomMap.get(rId)!;
      const assign = deduplicatedAssignments.get(rId)!;
      const cap = assign.capacityOverride ?? room.capacity;
      return {
        room,
        capacity: cap,
        remaining: cap,
        isAccessible: isRoomAccessible(room),
        nextSeatSeq: 1,
        invigilators: allInvigilatorEntries
          .filter((i) => i.roomId === rId)
          .map(({ userId, role }) => ({ userId, role })),
      };
    });

    const cwsnStudents = studentsToSeat
      .filter((s) => s.need.requiresAccessibleSeat)
      .sort(naturalRollCompare);
    const generalStudentsRaw = studentsToSeat
      .filter((s) => !s.need.requiresAccessibleSeat)
      .sort(naturalRollCompare);

    const accessibleCapacity = roomStates
      .filter((rs) => rs.isAccessible)
      .reduce((sum, rs) => sum + rs.capacity, 0);

    if (cwsnFirst && cwsnStudents.length > accessibleCapacity) {
      throw new SeatingError(
        "INSUFFICIENT_ACCESSIBLE_CAPACITY",
        `CWSN / accessible ground-floor seats required (${cwsnStudents.length}) exceed selected accessible room capacity (${accessibleCapacity}).`,
        422,
      );
    }

    const totalCapacity = roomStates.reduce((sum, rs) => sum + rs.capacity, 0);
    if (studentsToSeat.length > totalCapacity) {
      throw new SeatingError(
        "ROOM_CAPACITY_EXCEEDED",
        `Total students to seat (${studentsToSeat.length}) exceed selected rooms total capacity (${totalCapacity}).`,
        422,
      );
    }

    // Step 4: Place CWSN students first into accessible rooms (front rows; optional scribe room)
    const seatAssignments: {
      roomId: string;
      studentId: string;
      seatNumber: string;
      hallTicketNumber: string;
      requiresGroundFloor: boolean;
      compensatoryMinutes: number;
      cwsnAccommodationNote: string | null;
    }[] = [];

    const accessibleStates = roomStates
      .filter((rs) => rs.isAccessible)
      .sort((a, b) => {
        const scoreA =
          (a.room.floor === 0 ? 0 : 2) + (a.room.isWheelchairAccessible ? 0 : 1);
        const scoreB =
          (b.room.floor === 0 ? 0 : 2) + (b.room.isWheelchairAccessible ? 0 : 1);
        if (scoreA !== scoreB) return scoreA - scoreB;
        if (b.remaining !== a.remaining) return b.remaining - a.remaining;
        return a.room.code.localeCompare(b.room.code);
      });

    const assignStudentToRoom = (
      stu: typeof studentsToSeat[number],
      rs: RoomSlotState,
    ) => {
      const seatSeq = rs.nextSeatSeq;
      rs.nextSeatSeq += 1;
      rs.remaining -= 1;
      const { seatNumber, hallTicketNumber } = buildSeatAndTicketNumbers({
        examCode,
        classCode,
        roomCode: rs.room.code,
        seatSeq,
        colsPerRow,
      });
      seatAssignments.push({
        roomId: rs.room.id,
        studentId: stu.id,
        seatNumber,
        hallTicketNumber,
        requiresGroundFloor: stu.need.requiresAccessibleSeat,
        compensatoryMinutes: stu.compensatoryMinutes,
        cwsnAccommodationNote: stu.need.operationalNote,
      });
    };

    if (cwsnFirst && cwsnStudents.length > 0) {
      const scribeStudents = separateRoomForScribe
        ? cwsnStudents.filter((s) => s.need.needsScribe)
        : [];
      const otherCwsn = separateRoomForScribe
        ? cwsnStudents.filter((s) => !s.need.needsScribe)
        : cwsnStudents;

      if (separateRoomForScribe && scribeStudents.length > 0 && accessibleStates.length > 1) {
        const scribeRoom = accessibleStates[accessibleStates.length - 1]!;
        const nonScribeAccessible = accessibleStates.slice(0, -1);
        for (const s of scribeStudents) {
          const target =
            scribeRoom.remaining > 0
              ? scribeRoom
              : accessibleStates.find((rs) => rs.remaining > 0);
          if (!target) {
            throw new SeatingError(
              "INSUFFICIENT_ACCESSIBLE_CAPACITY",
              "Insufficient accessible seating for scribe students.",
              422,
            );
          }
          assignStudentToRoom(s, target);
        }
        for (const s of otherCwsn) {
          const target =
            nonScribeAccessible.find((rs) => rs.remaining > 0) ??
            accessibleStates.find((rs) => rs.remaining > 0);
          if (!target) {
            throw new SeatingError(
              "INSUFFICIENT_ACCESSIBLE_CAPACITY",
              "Insufficient accessible seating for CWSN students.",
              422,
            );
          }
          assignStudentToRoom(s, target);
        }
      } else {
        for (const s of cwsnStudents) {
          const target = accessibleStates.find((rs) => rs.remaining > 0);
          if (!target) {
            throw new SeatingError(
              "INSUFFICIENT_ACCESSIBLE_CAPACITY",
              "Insufficient accessible ground-floor seating for CWSN students.",
              422,
            );
          }
          assignStudentToRoom(s, target);
        }
      }
    }

    // Step 5 & 6: Order/interleave general students & fill remaining room capacity (largest remaining first)
    const orderedGeneral = shouldInterleave
      ? interleaveBySection(generalStudentsRaw)
      : generalStudentsRaw;
    const generalQueue = cwsnFirst
      ? orderedGeneral
      : shouldInterleave
        ? interleaveBySection(studentsToSeat.slice().sort(naturalRollCompare))
        : studentsToSeat.slice().sort(naturalRollCompare);

    const fillOrderRooms = roomStates
      .slice()
      .sort((a, b) => {
        if (b.remaining !== a.remaining) return b.remaining - a.remaining;
        return a.room.code.localeCompare(b.room.code);
      });

    for (const s of generalQueue) {
      const target = fillOrderRooms.find((rs) => rs.remaining > 0);
      if (!target) {
        throw new SeatingError(
          "ROOM_CAPACITY_EXCEEDED",
          "Insufficient room capacity remaining during seating assignment.",
          422,
        );
      }
      assignStudentToRoom(s, target);
    }

    // Step 7 & 8: Bump version cleanly (leaving prior rows immutable) and persist DRAFT
    const maxVersion = currentAllocations.reduce(
      (max, a) => Math.max(max, a.version),
      0,
    );
    const nextVersion = maxVersion + 1;
    const now = new Date();

    if (currentActiveAllocs.length > 0) {
      await tx
        .update(examRoomAllocations)
        .set({ isCurrent: false, updatedAt: now })
        .where(
          and(
            eq(examRoomAllocations.schoolId, schoolId),
            eq(examRoomAllocations.scheduleId, scheduleId),
            eq(examRoomAllocations.isCurrent, true),
          ),
        );

      await tx
        .update(examSeatings)
        .set({ isCurrent: false, updatedAt: now })
        .where(
          and(
            eq(examSeatings.schoolId, schoolId),
            eq(examSeatings.scheduleId, scheduleId),
            eq(examSeatings.isCurrent, true),
          ),
        );
    }

    const insertedAllocations = await tx
      .insert(examRoomAllocations)
      .values(
        roomStates.map((rs) => ({
          schoolId,
          examId,
          scheduleId,
          roomId: rs.room.id,
          capacityOverride:
            deduplicatedAssignments.get(rs.room.id)?.capacityOverride ?? null,
          seatsAllocated: rs.capacity - rs.remaining,
          status: "DRAFT" as const,
          version: nextVersion,
          isCurrent: true,
          allocatedById: actor.userId,
          allocatedAt: now,
        })),
      )
      .returning();

    const allocIdByRoom = new Map(
      insertedAllocations.map((a) => [a.roomId, a.id]),
    );

    const invValues = allInvigilatorEntries
      .map((inv) => {
        const allocationId = allocIdByRoom.get(inv.roomId);
        if (!allocationId) return null;
        return {
          schoolId,
          allocationId,
          userId: inv.userId,
          role: inv.role,
        };
      })
      .filter((v): v is NonNullable<typeof v> => v !== null);

    if (invValues.length > 0) {
      await tx.insert(examRoomInvigilators).values(invValues);
    }

    if (seatAssignments.length > 0) {
      await tx.insert(examSeatings).values(
        seatAssignments.map((sa) => ({
          schoolId,
          examId,
          scheduleId,
          roomId: sa.roomId,
          studentId: sa.studentId,
          seatNumber: sa.seatNumber,
          hallTicketNumber: sa.hallTicketNumber,
          requiresGroundFloor: sa.requiresGroundFloor,
          compensatoryMinutes: sa.compensatoryMinutes,
          cwsnAccommodationNote: sa.cwsnAccommodationNote,
          version: nextVersion,
          isCurrent: true,
        })),
      );
    }

    await tx.insert(auditLogs).values({
      userId: actor.userId,
      userEmail: actor.email || "coordinator@schoolmitra.internal",
      userRole: actor.role,
      schoolId,
      action: "WRITE",
      tableName: "exam_room_allocations",
      recordId: insertedAllocations[0]?.id ?? scheduleId,
      purposeId: confirmRegenerate ? "seating_regenerated" : "seating_allocated",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "ExamSeatingEngine",
      metadata: {
        examId,
        scheduleId,
        version: nextVersion,
        roomsCount: insertedAllocations.length,
        seatsAllocated: seatAssignments.length,
        cwsnCount: cwsnStudents.length,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: scheduleId,
      eventType: "SeatingAllocatedEvent",
      payload: {
        examId,
        scheduleId,
        version: nextVersion,
        seatsAllocated: seatAssignments.length,
        roomsCount: insertedAllocations.length,
      },
      status: "PENDING",
    });

    return {
      version: nextVersion,
      status: "DRAFT" as const,
      seatsAllocated: seatAssignments.length,
      cwsnAccommodated: seatAssignments.filter((s) => s.requiresGroundFloor).length,
      roomsCount: insertedAllocations.length,
      allocations: insertedAllocations,
    };
  });
}

/**
 * Publishes the current DRAFT seating plan for an exam schedule.
 */
export async function publishSeating(params: {
  schoolId: string;
  examId: string;
  scheduleId: string;
  actor: { userId: string; email?: string | null | undefined; role: string };
  auditCtx?: { ipAddress?: string | undefined; userAgent?: string | undefined };
}) {
  const { schoolId, examId, scheduleId, actor, auditCtx } = params;

  return await withTenant(schoolId, async (tx) => {
    const schedule = await tx.query.examSchedules.findFirst({
      where: and(
        eq(examSchedules.id, scheduleId),
        eq(examSchedules.examId, examId),
        eq(examSchedules.schoolId, schoolId),
      ),
    });
    if (!schedule) {
      throw new SeatingError(
        "SCHEDULE_NOT_FOUND",
        "Exam schedule not found.",
        404,
      );
    }

    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext('seating_date'), hashtext(${`${schoolId}:${schedule.examDate}`}))`,
    );

    const currentAllocs = await tx.query.examRoomAllocations.findMany({
      where: and(
        eq(examRoomAllocations.schoolId, schoolId),
        eq(examRoomAllocations.scheduleId, scheduleId),
        eq(examRoomAllocations.isCurrent, true),
      ),
    });

    if (currentAllocs.length === 0) {
      throw new SeatingError(
        "SEATING_NOT_FOUND",
        "No seating allocation exists for this exam schedule yet.",
        404,
      );
    }

    const now = new Date();
    const updated = await tx
      .update(examRoomAllocations)
      .set({ status: "PUBLISHED", updatedAt: now })
      .where(
        and(
          eq(examRoomAllocations.schoolId, schoolId),
          eq(examRoomAllocations.scheduleId, scheduleId),
          eq(examRoomAllocations.isCurrent, true),
        ),
      )
      .returning();

    const totalSeats = updated.reduce((s, a) => s + a.seatsAllocated, 0);

    await tx.insert(auditLogs).values({
      userId: actor.userId,
      userEmail: actor.email || "coordinator@schoolmitra.internal",
      userRole: actor.role,
      schoolId,
      action: "WRITE",
      tableName: "exam_room_allocations",
      recordId: updated[0]?.id ?? scheduleId,
      purposeId: "seating_published",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "ExamSeatingEngine",
      metadata: {
        examId,
        scheduleId,
        version: updated[0]?.version,
        roomsCount: updated.length,
        totalSeats,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: scheduleId,
      eventType: "SeatingPublishedEvent",
      payload: {
        examId,
        scheduleId,
        version: updated[0]?.version ?? 1,
        roomsCount: updated.length,
        totalSeats,
      },
      status: "PENDING",
    });

    return {
      status: "PUBLISHED" as const,
      version: updated[0]?.version ?? 1,
      roomsCount: updated.length,
      totalSeats,
    };
  });
}

export interface SeatingGridSeat {
  id: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  rollNumber: string | null;
  sectionName: string | null;
  seatNumber: string;
  hallTicketNumber: string;
  requiresGroundFloor: boolean;
  compensatoryMinutes: number;
  cwsnAccommodationNote: string | null;
  isCwsn: boolean;
  cwsnNeedsScribe: boolean;
}

export interface SeatingGridRoom {
  allocationId: string;
  roomId: string;
  roomCode: string;
  roomName: string;
  building: string | null;
  floor: number | null;
  isWheelchairAccessible: boolean;
  status: "DRAFT" | "PUBLISHED";
  version: number;
  seatsAllocated: number;
  capacity: number;
  invigilators: {
    userId: string;
    name: string;
    email: string;
    role: ExamInvigilatorRole;
  }[];
  seats: SeatingGridSeat[];
}

export interface SeatingGridResult {
  scheduleId: string;
  examId: string;
  examName: string;
  subjectName: string;
  className: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  mode: "INVIGILATOR" | "NOTICE_BOARD";
  status: "DRAFT" | "PUBLISHED" | "NONE";
  version: number;
  rooms: SeatingGridRoom[];
}

function decryptDisplayName(firstEnc: string | null, lastEnc: string | null): string {
  const first = (decryptData(firstEnc) || firstEnc || "").trim();
  const last = (decryptData(lastEnc) || lastEnc || "").trim();
  return `${first} ${last}`.trim() || "Student";
}

/**
 * Retrieves room-wise seating grid for an exam schedule.
 * - `"INVIGILATOR"` mode shows operational CWSN notes & compensatory minutes.
 * - `"NOTICE_BOARD"` mode strips ALL CWSN flags and accommodation notes to protect student privacy.
 */
export async function getSeatingGrid(params: {
  schoolId: string;
  scheduleId: string;
  roomId?: string | undefined;
  mode?: "INVIGILATOR" | "NOTICE_BOARD" | undefined;
  publishedOnly?: boolean | undefined;
}): Promise<SeatingGridResult> {
  const {
    schoolId,
    scheduleId,
    roomId,
    mode = "INVIGILATOR",
    publishedOnly = false,
  } = params;

  return await withTenant(schoolId, async (tx) => {
    const schedule = await tx.query.examSchedules.findFirst({
      where: and(
        eq(examSchedules.id, scheduleId),
        eq(examSchedules.schoolId, schoolId),
      ),
      with: {
        exam: true,
        subject: true,
        class: true,
      },
    });

    if (!schedule || !schedule.exam) {
      throw new SeatingError(
        "SCHEDULE_NOT_FOUND",
        "Exam schedule not found.",
        404,
      );
    }

    const allocWhere = [
      eq(examRoomAllocations.schoolId, schoolId),
      eq(examRoomAllocations.scheduleId, scheduleId),
      eq(examRoomAllocations.isCurrent, true),
    ];
    if (roomId) {
      allocWhere.push(eq(examRoomAllocations.roomId, roomId));
    }
    if (publishedOnly) {
      allocWhere.push(eq(examRoomAllocations.status, "PUBLISHED"));
    }

    const allocs = await tx.query.examRoomAllocations.findMany({
      where: and(...allocWhere),
      with: {
        room: true,
        invigilators: {
          with: { user: true },
        },
      },
      orderBy: [asc(examRoomAllocations.createdAt)],
    });

    if (allocs.length === 0) {
      return {
        scheduleId,
        examId: schedule.examId,
        examName: schedule.exam.name,
        subjectName: schedule.subject?.name || "Subject",
        className: schedule.class?.displayName || "Class",
        examDate: schedule.examDate,
        startTime: schedule.startTime,
        durationMinutes: schedule.durationMinutes,
        mode,
        status: "NONE",
        version: 0,
        rooms: [],
      };
    }

    const seatWhere = [
      eq(examSeatings.schoolId, schoolId),
      eq(examSeatings.scheduleId, scheduleId),
      eq(examSeatings.isCurrent, true),
    ];
    if (roomId) {
      seatWhere.push(eq(examSeatings.roomId, roomId));
    }

    const seatRows = await tx.query.examSeatings.findMany({
      where: and(...seatWhere),
      with: { student: true },
      orderBy: [asc(examSeatings.hallTicketNumber)],
    });

    const gridSectionIds = Array.from(
      new Set(
        seatRows
          .map((s) => s.student?.currentSectionId)
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const gridSections =
      gridSectionIds.length > 0
        ? await tx.query.sections.findMany({
            where: and(
              eq(sections.schoolId, schoolId),
              inArray(sections.id, gridSectionIds),
            ),
            columns: { id: true, name: true },
          })
        : [];
    const gridSectionMap = new Map(gridSections.map((sec) => [sec.id, sec.name]));

    const isNoticeBoard = mode === "NOTICE_BOARD";

    const seatsByRoom = new Map<string, SeatingGridSeat[]>();
    for (const s of seatRows) {
      const list = seatsByRoom.get(s.roomId) ?? [];
      list.push({
        id: s.id,
        studentId: s.studentId,
        studentName: s.student
          ? decryptDisplayName(
              s.student.firstNameEncrypted,
              s.student.lastNameEncrypted,
            )
          : "Student",
        admissionNumber: s.student?.admissionNumber || "",
        rollNumber: s.student?.rollNumber ?? null,
        sectionName:
          (s.student?.currentSectionId &&
            gridSectionMap.get(s.student.currentSectionId)) ||
          null,
        seatNumber: s.seatNumber,
        hallTicketNumber: s.hallTicketNumber,
        requiresGroundFloor: isNoticeBoard ? false : s.requiresGroundFloor,
        compensatoryMinutes: isNoticeBoard ? 0 : s.compensatoryMinutes,
        cwsnAccommodationNote: isNoticeBoard ? null : s.cwsnAccommodationNote,
        isCwsn: isNoticeBoard ? false : Boolean(s.student?.isCwsn),
        cwsnNeedsScribe: isNoticeBoard
          ? false
          : Boolean(s.student?.cwsnNeedsScribe),
      });
      seatsByRoom.set(s.roomId, list);
    }

    const gridRooms: SeatingGridRoom[] = allocs
      .slice()
      .sort((a, b) =>
        (a.room?.code || "").localeCompare(b.room?.code || ""),
      )
      .map((a) => ({
        allocationId: a.id,
        roomId: a.roomId,
        roomCode: a.room?.code || "ROOM",
        roomName: a.room?.name || "Room",
        building: a.room?.building ?? null,
        floor: a.room?.floor ?? null,
        isWheelchairAccessible: a.room?.isWheelchairAccessible ?? false,
        status: a.status,
        version: a.version,
        seatsAllocated: a.seatsAllocated,
        capacity: a.capacityOverride ?? a.room?.capacity ?? 30,
        invigilators: (a.invigilators ?? []).map((inv) => ({
          userId: inv.userId,
          name: inv.user?.email?.split("@")[0] || "Staff",
          email: inv.user?.email || "",
          role: inv.role,
        })),
        seats: seatsByRoom.get(a.roomId) ?? [],
      }));

    return {
      scheduleId,
      examId: schedule.examId,
      examName: schedule.exam.name,
      subjectName: schedule.subject?.name || "Subject",
      className: schedule.class?.displayName || "Class",
      examDate: schedule.examDate,
      startTime: schedule.startTime,
      durationMinutes: schedule.durationMinutes,
      mode,
      status: allocs.some((a) => a.status === "PUBLISHED")
        ? "PUBLISHED"
        : "DRAFT",
      version: allocs[0]?.version ?? 1,
      rooms: gridRooms,
    };
  });
}
