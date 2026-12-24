import { withTenant } from "@schoolmitra/database";
import type { BellPeriodType } from "./examBoardBlueprints";
import {
  bellSchedule,
  classes,
  sections,
  subjects,
  classSubjects,
  sectionSubjectTeachers,
  rooms,
  staff,
  leaveRequests,
  timetablePeriods,
  timetableSubstitutions,
  timetableGenerationConfigs,
  timetableGenerationRuns,
  academicCalendarEvents,
  auditLogs,
  domainEvents,
  users,
  userRoles,
  roles,
} from "@schoolmitra/database/schema";
import { and, eq, desc, asc, isNull, inArray, lte, gte, sql } from "drizzle-orm";
import { decryptData } from "@/lib/encryption";
import { getDayOfWeek } from "@/lib/timetableClashEngine";
import type {
  SaveTimetableConfigInput,
  TimetableConstraintsInput,
  TimetableWeekday,
} from "@schoolmitra/validators";
import { DEFAULT_TIMETABLE_CONSTRAINTS } from "@schoolmitra/validators";

export const MAX_SOLVER_STEPS = 25_000;
const NON_INSTRUCTIONAL_TYPES = new Set(["BREAK", "LUNCH", "ASSEMBLY", "SNACK_BREAK"]);

export interface SolverBellPeriod {
  periodNumber: number;
  name: string;
  startTime: string;
  endTime: string;
  periodType: string;
}

export interface SolverRoom {
  id: string;
  code: string;
  name: string;
  roomType: string;
  labCategory: string;
}

export interface SolverRequirement {
  sectionId: string;
  sectionName: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  subjectType: string;
  requiredLabCategory: string;
  electiveBlockGroup: string | null;
  teacherId: string;
  teacherName: string;
  defaultRoomId: string | null;
  periodsPerWeek: number;
  isHeavy?: boolean;
}

export interface SolverInput {
  weekdays: TimetableWeekday[];
  bellPeriods: SolverBellPeriod[];
  rooms: SolverRoom[];
  requirements: SolverRequirement[];
  constraints: TimetableConstraintsInput;
}

export interface DraftSlot {
  sectionId: string;
  dayOfWeek: TimetableWeekday;
  periodNumber: number;
  startTime: string;
  endTime: string;
  periodType: BellPeriodType;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  teacherId: string;
  teacherName: string;
  roomId: string | null;
  roomNumber: string | null;
  electiveBlockGroup: string | null;
}

export interface UnplacedConflict {
  sectionId: string;
  sectionName: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  requiredPeriods: number;
  placedPeriods: number;
  reason: string;
}

export interface PreFlightDiagnostic {
  code:
    | "NO_BELL_SCHEDULE"
    | "SECTION_SLOT_OVERFLOW"
    | "TEACHER_OVERLOAD"
    | "MISSING_LAB_ROOM"
    | "MISSING_TEACHER";
  severity: "ERROR" | "WARNING";
  message: string;
  entityId?: string;
}

export interface SolverOutput {
  qualityScore: number;
  totalRequiredSlots: number;
  totalPlacedSlots: number;
  placedSlots: DraftSlot[];
  unplacedConflicts: UnplacedConflict[];
  diagnostics: PreFlightDiagnostic[];
  stepsUsed: number;
  abortedEarly: boolean;
}

function isBreakLikePeriod(periodType: string): boolean {
  return NON_INSTRUCTIONAL_TYPES.has(periodType.toUpperCase());
}

/**
 * Computes instructional slots grouped with break-barrier indices:
 * If a BREAK/LUNCH/ASSEMBLY sits between period 3 and period 4, their barrierSegment differs,
 * so consecutive-subject rules never treat them as adjacent.
 */
function buildInstructionalSlots(bellPeriods: SolverBellPeriod[]) {
  const sorted = [...bellPeriods].sort((a, b) => a.periodNumber - b.periodNumber);
  const result: Array<SolverBellPeriod & { barrierSegment: number; isFirstOrLast: boolean }> = [];
  let segment = 0;

  for (const p of sorted) {
    if (isBreakLikePeriod(p.periodType)) {
      segment += 1;
      continue;
    }
    result.push({
      ...p,
      barrierSegment: segment,
      isFirstOrLast: false,
    });
  }

  if (result.length > 0) {
    result[0]!.isFirstOrLast = true;
    result[result.length - 1]!.isFirstOrLast = true;
  }

  return result;
}

function getEffectiveLabCategory(req: SolverRequirement): string {
  if (req.requiredLabCategory && req.requiredLabCategory !== "NONE") {
    return req.requiredLabCategory;
  }
  return "NONE";
}

function needsLabRoom(
  req: SolverRequirement,
  constraints: TimetableConstraintsInput,
): boolean {
  if (!constraints.labRequiresLabRoom) return false;
  return req.subjectType === "PRACTICAL" || getEffectiveLabCategory(req) !== "NONE";
}

export function runPreFlightDiagnostics(input: SolverInput): PreFlightDiagnostic[] {
  const diagnostics: PreFlightDiagnostic[] = [];
  const instructional = buildInstructionalSlots(input.bellPeriods);

  if (instructional.length === 0) {
    diagnostics.push({
      code: "NO_BELL_SCHEDULE",
      severity: "ERROR",
      message: "No instructional periods configured in bell_schedule.",
    });
    return diagnostics;
  }

  const weeklySlotsPerSection = instructional.length * input.weekdays.length;

  // 1. Section capacity (parallel electiveBlockGroup shares 1 slot per block)
  const sectionDemand = new Map<string, { name: string; slots: number; seenGroups: Set<string> }>();
  const teacherDemand = new Map<string, { name: string; slots: number }>();

  for (const req of input.requirements) {
    if (!req.teacherId) {
      diagnostics.push({
        code: "MISSING_TEACHER",
        severity: "ERROR",
        message: `No teacher assigned for ${req.subjectName} in ${req.className} ${req.sectionName}.`,
        entityId: req.sectionId,
      });
    }

    const secEntry = sectionDemand.get(req.sectionId) ?? {
      name: `${req.className} ${req.sectionName}`,
      slots: 0,
      seenGroups: new Set<string>(),
    };
    if (req.electiveBlockGroup) {
      if (!secEntry.seenGroups.has(req.electiveBlockGroup)) {
        secEntry.seenGroups.add(req.electiveBlockGroup);
        secEntry.slots += req.periodsPerWeek;
      }
    } else {
      secEntry.slots += req.periodsPerWeek;
    }
    sectionDemand.set(req.sectionId, secEntry);

    if (req.teacherId) {
      const tEntry = teacherDemand.get(req.teacherId) ?? {
        name: req.teacherName,
        slots: 0,
      };
      tEntry.slots += req.periodsPerWeek;
      teacherDemand.set(req.teacherId, tEntry);
    }

    // Lab room availability check
    if (needsLabRoom(req, input.constraints)) {
      const reqCat = getEffectiveLabCategory(req);
      const matchingLabs = input.rooms.filter((r) => {
        if (r.roomType !== "LAB") return false;
        if (!input.constraints.matchLabCategory || reqCat === "NONE") return true;
        return r.labCategory === reqCat;
      });
      if (matchingLabs.length === 0) {
        diagnostics.push({
          code: "MISSING_LAB_ROOM",
          severity: "ERROR",
          message: `No active LAB room matches category ${reqCat} for ${req.subjectName} (${req.className} ${req.sectionName}).`,
          entityId: req.subjectId,
        });
      }
    }
  }

  for (const [secId, info] of sectionDemand.entries()) {
    if (info.slots > weeklySlotsPerSection) {
      diagnostics.push({
        code: "SECTION_SLOT_OVERFLOW",
        severity: "ERROR",
        message: `${info.name} requires ${info.slots} periods/week but only ${weeklySlotsPerSection} instructional slots exist.`,
        entityId: secId,
      });
    }
  }

  for (const [tId, info] of teacherDemand.entries()) {
    if (info.slots > input.constraints.maxPeriodsPerTeacherWeek) {
      diagnostics.push({
        code: "TEACHER_OVERLOAD",
        severity: "ERROR",
        message: `Teacher ${info.name} is assigned ${info.slots} periods/week, exceeding maxPeriodsPerTeacherWeek (${input.constraints.maxPeriodsPerTeacherWeek}).`,
        entityId: tId,
      });
    }
  }

  return diagnostics;
}

/**
 * Pure deterministic bounded backtracking timetable solver.
 * Zero DB I/O — suitable for unit tests and BullMQ workers alike.
 */
export function solveTimetable(input: SolverInput): SolverOutput {
  const diagnostics = runPreFlightDiagnostics(input);
  const instructional = buildInstructionalSlots(input.bellPeriods);
  const totalRequiredSlots = input.requirements.reduce(
    (sum, r) => sum + r.periodsPerWeek,
    0,
  );

  if (instructional.length === 0 || totalRequiredSlots === 0) {
    return {
      qualityScore: totalRequiredSlots === 0 ? 1 : 0,
      totalRequiredSlots,
      totalPlacedSlots: 0,
      placedSlots: [],
      unplacedConflicts: [],
      diagnostics,
      stepsUsed: 0,
      abortedEarly: false,
    };
  }

  const roomById = new Map(input.rooms.map((r) => [r.id, r]));

  // Expand each requirement into individual slot demands, sorted deterministically
  const sortedReqs = [...input.requirements].sort((a, b) => {
    const aLab = needsLabRoom(a, input.constraints) ? 0 : 1;
    const bLab = needsLabRoom(b, input.constraints) ? 0 : 1;
    if (aLab !== bLab) return aLab - bLab;
    if (a.periodsPerWeek !== b.periodsPerWeek) {
      return b.periodsPerWeek - a.periodsPerWeek;
    }
    return `${a.sectionId}:${a.subjectId}`.localeCompare(
      `${b.sectionId}:${b.subjectId}`,
    );
  });

  function hhmmToMin(t: string): number {
    const [h = 0, m = 0] = String(t).slice(0, 5).split(":").map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  }
  function hhmmOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
    return hhmmToMin(aStart) < hhmmToMin(bEnd) && hhmmToMin(bStart) < hhmmToMin(aEnd);
  }

  // State tracking
  // Key: `${day}:${periodNumber}`
  const teacherBusy = new Set<string>(); // `${teacherId}:${day}:${period}`
  const roomBusy = new Set<string>(); // `${roomId}:${day}:${period}`
  const teacherIntervals = new Map<string, Array<{ startTime: string; endTime: string }>>(); // `${teacherId}:${day}`
  const roomIntervals = new Map<string, Array<{ startTime: string; endTime: string }>>(); // `${roomId}:${day}`
  // Section slot -> Set of electiveBlockGroups (null serialized as "__CORE__")
  const sectionSlotGroups = new Map<string, Set<string>>();
  const sectionSlotSubjects = new Map<string, Map<string, string>>(); // `${sectionId}:${day}:${period}` -> subjectId
  const teacherDayCount = new Map<string, number>(); // `${teacherId}:${day}`
  const teacherWeekCount = new Map<string, number>(); // `${teacherId}`
  const placedSlots: DraftSlot[] = [];
  const placedPerReq = new Map<string, number>(); // `${sectionId}:${subjectId}`

  function candidateRoomsFor(req: SolverRequirement): Array<SolverRoom | null> {
    if (needsLabRoom(req, input.constraints)) {
      const reqCat = getEffectiveLabCategory(req);
      return input.rooms
        .filter((r) => {
          if (r.roomType !== "LAB") return false;
          if (!input.constraints.matchLabCategory || reqCat === "NONE") return true;
          return r.labCategory === reqCat;
        })
        .sort((a, b) => a.id.localeCompare(b.id));
    }
    if (req.defaultRoomId && roomById.has(req.defaultRoomId)) {
      return [roomById.get(req.defaultRoomId)!];
    }
    return [null];
  }

  function isSlotFeasible(
    req: SolverRequirement,
    day: TimetableWeekday,
    period: SolverBellPeriod & { barrierSegment: number; isFirstOrLast: boolean },
    room: SolverRoom | null,
  ): boolean {
    if (!req.teacherId) return false;
    const tKey = `${req.teacherId}:${day}:${period.periodNumber}`;
    if (teacherBusy.has(tKey)) return false;
    const tInt = teacherIntervals.get(`${req.teacherId}:${day}`);
    if (tInt?.some((iv) => hhmmOverlap(iv.startTime, iv.endTime, period.startTime, period.endTime))) {
      return false;
    }

    const tDay = teacherDayCount.get(`${req.teacherId}:${day}`) ?? 0;
    if (tDay >= input.constraints.maxPeriodsPerTeacherDay) return false;

    const tWeek = teacherWeekCount.get(req.teacherId) ?? 0;
    if (tWeek >= input.constraints.maxPeriodsPerTeacherWeek) return false;

    if (room) {
      const rKey = `${room.id}:${day}:${period.periodNumber}`;
      if (roomBusy.has(rKey)) return false;
      const rInt = roomIntervals.get(`${room.id}:${day}`);
      if (rInt?.some((iv) => hhmmOverlap(iv.startTime, iv.endTime, period.startTime, period.endTime))) {
        return false;
      }
    }

    const secKey = `${req.sectionId}:${day}:${period.periodNumber}`;
    const groups = sectionSlotGroups.get(secKey);
    if (groups && groups.size > 0) {
      // Parallel elective block sharing: only allowed if both share the SAME non-null electiveBlockGroup
      if (!req.electiveBlockGroup) return false;
      if (groups.has("__CORE__")) return false;
      if (!groups.has(req.electiveBlockGroup)) return false;
      const subMap = sectionSlotSubjects.get(secKey);
      if (subMap && subMap.has(req.subjectId)) return false;
    }

    // Consecutive same-subject check (respecting break barriers)
    const maxConsec = input.constraints.maxConsecutiveSameSubject;
    const sameDaySameSeg = instructional.filter(
      (p) => p.barrierSegment === period.barrierSegment,
    );
    const idxInSeg = sameDaySameSeg.findIndex(
      (p) => p.periodNumber === period.periodNumber,
    );
    let streak = 1;
    for (let i = idxInSeg - 1; i >= 0; i--) {
      const prevP = sameDaySameSeg[i]!;
      const prevSubs = sectionSlotSubjects.get(
        `${req.sectionId}:${day}:${prevP.periodNumber}`,
      );
      if (prevSubs?.has(req.subjectId)) streak++;
      else break;
    }
    for (let i = idxInSeg + 1; i < sameDaySameSeg.length; i++) {
      const nextP = sameDaySameSeg[i]!;
      const nextSubs = sectionSlotSubjects.get(
        `${req.sectionId}:${day}:${nextP.periodNumber}`,
      );
      if (nextSubs?.has(req.subjectId)) streak++;
      else break;
    }
    if (streak > maxConsec) return false;

    return true;
  }

  function scoreSlot(
    req: SolverRequirement,
    day: TimetableWeekday,
    period: SolverBellPeriod & { barrierSegment: number; isFirstOrLast: boolean },
  ): number {
    let score = 100;

    // Spread same subject across days: penalize if subject already placed on this day
    let sameSubjectToday = 0;
    for (const p of instructional) {
      const subMap = sectionSlotSubjects.get(
        `${req.sectionId}:${day}:${p.periodNumber}`,
      );
      if (subMap?.has(req.subjectId)) sameSubjectToday++;
    }
    score -= sameSubjectToday * 30;

    // Avoid teacher gaps if enabled
    if (input.constraints.avoidTeacherGaps) {
      const teacherPeriodsToday = instructional
        .filter((p) => teacherBusy.has(`${req.teacherId}:${day}:${p.periodNumber}`))
        .map((p) => p.periodNumber);
      if (teacherPeriodsToday.length > 0) {
        const adjacent = teacherPeriodsToday.some(
          (pn) => Math.abs(pn - period.periodNumber) === 1,
        );
        score += adjacent ? 10 : -8;
      }
    }

    // Avoid first/last period for heavy subjects if configured
    if (
      input.constraints.avoidFirstLastForHeavySubjects &&
      req.isHeavy &&
      period.isFirstOrLast
    ) {
      score -= 15;
    }

    return score;
  }

  function place(
    req: SolverRequirement,
    day: TimetableWeekday,
    period: SolverBellPeriod,
    room: SolverRoom | null,
  ) {
    teacherBusy.add(`${req.teacherId}:${day}:${period.periodNumber}`);
    const tIntKey = `${req.teacherId}:${day}`;
    const tIntArr = teacherIntervals.get(tIntKey) ?? [];
    tIntArr.push({ startTime: period.startTime, endTime: period.endTime });
    teacherIntervals.set(tIntKey, tIntArr);
    if (room) {
      roomBusy.add(`${room.id}:${day}:${period.periodNumber}`);
      const rIntKey = `${room.id}:${day}`;
      const rIntArr = roomIntervals.get(rIntKey) ?? [];
      rIntArr.push({ startTime: period.startTime, endTime: period.endTime });
      roomIntervals.set(rIntKey, rIntArr);
    }

    const secKey = `${req.sectionId}:${day}:${period.periodNumber}`;
    const groups = sectionSlotGroups.get(secKey) ?? new Set<string>();
    groups.add(req.electiveBlockGroup ?? "__CORE__");
    sectionSlotGroups.set(secKey, groups);

    const subMap = sectionSlotSubjects.get(secKey) ?? new Map<string, string>();
    subMap.set(req.subjectId, req.teacherId);
    sectionSlotSubjects.set(secKey, subMap);

    teacherDayCount.set(
      `${req.teacherId}:${day}`,
      (teacherDayCount.get(`${req.teacherId}:${day}`) ?? 0) + 1,
    );
    teacherWeekCount.set(
      req.teacherId,
      (teacherWeekCount.get(req.teacherId) ?? 0) + 1,
    );

    const reqKey = `${req.sectionId}:${req.subjectId}`;
    placedPerReq.set(reqKey, (placedPerReq.get(reqKey) ?? 0) + 1);

    placedSlots.push({
      sectionId: req.sectionId,
      dayOfWeek: day,
      periodNumber: period.periodNumber,
      startTime: period.startTime,
      endTime: period.endTime,
      periodType: needsLabRoom(req, input.constraints) ? "LAB" : "REGULAR",
      subjectId: req.subjectId,
      subjectName: req.subjectName,
      subjectCode: req.subjectCode,
      teacherId: req.teacherId,
      teacherName: req.teacherName,
      roomId: room?.id ?? null,
      roomNumber: room?.code ?? null,
      electiveBlockGroup: req.electiveBlockGroup,
    });
  }

  let stepsUsed = 0;
  let abortedEarly = false;

  // Build slot tasks ordered by tightness (MRV heuristic)
  const tasks: SolverRequirement[] = [];
  for (const req of sortedReqs) {
    for (let i = 0; i < req.periodsPerWeek; i++) {
      tasks.push(req);
    }
  }

  for (const req of tasks) {
    if (stepsUsed >= MAX_SOLVER_STEPS) {
      abortedEarly = true;
      break;
    }

    const roomsList = candidateRoomsFor(req);
    let bestChoice: {
      day: TimetableWeekday;
      period: (typeof instructional)[number];
      room: SolverRoom | null;
      score: number;
    } | null = null;

    for (const day of input.weekdays) {
      for (const period of instructional) {
        for (const room of roomsList) {
          stepsUsed++;
          if (stepsUsed >= MAX_SOLVER_STEPS) {
            abortedEarly = true;
            break;
          }
          if (!isSlotFeasible(req, day, period, room)) continue;
          const score = scoreSlot(req, day, period);
          if (!bestChoice || score > bestChoice.score) {
            bestChoice = { day, period, room, score };
          }
        }
        if (abortedEarly) break;
      }
      if (abortedEarly) break;
    }

    if (bestChoice) {
      place(req, bestChoice.day, bestChoice.period, bestChoice.room);
    }
  }

  const unplacedConflicts: UnplacedConflict[] = [];
  for (const req of sortedReqs) {
    const placed = placedPerReq.get(`${req.sectionId}:${req.subjectId}`) ?? 0;
    if (placed < req.periodsPerWeek) {
      const reason = !req.teacherId
        ? "No teacher assigned"
        : needsLabRoom(req, input.constraints) &&
            candidateRoomsFor(req).length === 0
          ? `No matching LAB room (${getEffectiveLabCategory(req)})`
          : "No conflict-free slot available under teacher/room/consecutive constraints";
      unplacedConflicts.push({
        sectionId: req.sectionId,
        sectionName: `${req.className} ${req.sectionName}`,
        subjectId: req.subjectId,
        subjectName: req.subjectName,
        teacherId: req.teacherId,
        requiredPeriods: req.periodsPerWeek,
        placedPeriods: placed,
        reason,
      });
    }
  }

  const qualityScore =
    totalRequiredSlots > 0
      ? Number((placedSlots.length / totalRequiredSlots).toFixed(4))
      : 1;

  return {
    qualityScore,
    totalRequiredSlots,
    totalPlacedSlots: placedSlots.length,
    placedSlots,
    unplacedConflicts,
    diagnostics,
    stepsUsed,
    abortedEarly,
  };
}

function safeDecryptName(
  nameEnc: string | null | undefined,
  fallback: string,
): string {
  try {
    const val = nameEnc ? decryptData(nameEnc) : "";
    return (val ?? "").trim() || fallback;
  } catch {
    return fallback;
  }
}

export async function saveTimetableConfig(
  schoolId: string,
  input: SaveTimetableConfigInput,
  actor: { userId: string; email: string; role: string },
) {
  if (!["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"].includes(actor.role)) {
    throw new Error("FORBIDDEN: Only School Admin or Principal may save timetable config.");
  }

  return withTenant(schoolId, async (tx) => {
    const now = new Date();
    if (input.configId) {
      const [updated] = await tx
        .update(timetableGenerationConfigs)
        .set({
          academicYearId: input.academicYearId,
          effectiveFrom: input.effectiveFrom,
          weekdays: input.weekdays,
          constraints: input.constraints,
          updatedAt: now,
        })
        .where(
          and(
            eq(timetableGenerationConfigs.id, input.configId),
            eq(timetableGenerationConfigs.schoolId, schoolId),
          ),
        )
        .returning();
      if (!updated) throw new Error("NOT_FOUND: Timetable config not found.");
      return updated;
    }

    const [created] = await tx
      .insert(timetableGenerationConfigs)
      .values({
        schoolId,
        academicYearId: input.academicYearId,
        effectiveFrom: input.effectiveFrom,
        weekdays: input.weekdays,
        constraints: input.constraints,
        status: "DRAFT",
        createdById: actor.userId,
      })
      .returning();

    if (!created) throw new Error("Failed to create timetable generation config.");
    return created;
  });
}

export async function createTimetableRunRow(
  schoolId: string,
  configId: string,
) {
  return withTenant(schoolId, async (tx) => {
    const cfg = await tx.query.timetableGenerationConfigs.findFirst({
      where: and(
        eq(timetableGenerationConfigs.id, configId),
        eq(timetableGenerationConfigs.schoolId, schoolId),
      ),
    });
    if (!cfg) throw new Error("NOT_FOUND: Timetable generation config not found.");

    const latestRun = await tx.query.timetableGenerationRuns.findFirst({
      where: eq(timetableGenerationRuns.schoolId, schoolId),
      orderBy: [desc(timetableGenerationRuns.timetableVersion)],
      columns: { timetableVersion: true },
    });

    const nextVersion = (latestRun?.timetableVersion ?? 0) + 1;

    const [run] = await tx
      .insert(timetableGenerationRuns)
      .values({
        schoolId,
        configId: cfg.id,
        status: "QUEUED",
        timetableVersion: nextVersion,
      })
      .returning();

    if (!run) throw new Error("Failed to create timetable generation run.");
    return run;
  });
}

export async function generateTimetable(
  schoolId: string,
  configId: string,
  existingRunId?: string,
) {
  const run = existingRunId
    ? { id: existingRunId }
    : await createTimetableRunRow(schoolId, configId);

  try {
    const solverInput = await withTenant(schoolId, async (tx) => {
      await tx
        .update(timetableGenerationRuns)
        .set({ status: "RUNNING", updatedAt: new Date() })
        .where(
          and(
            eq(timetableGenerationRuns.id, run.id),
            eq(timetableGenerationRuns.schoolId, schoolId),
          ),
        );

      const cfg = await tx.query.timetableGenerationConfigs.findFirst({
        where: and(
          eq(timetableGenerationConfigs.id, configId),
          eq(timetableGenerationConfigs.schoolId, schoolId),
        ),
      });
      if (!cfg) throw new Error("NOT_FOUND: Timetable config not found.");

      const [bellRows, roomRows, classRows, sectionRows, csRows, sstRows, subjRows, userRows] =
        await Promise.all([
          tx.query.bellSchedule.findMany({
            where: and(
              eq(bellSchedule.schoolId, schoolId),
              eq(bellSchedule.isActive, true),
              isNull(bellSchedule.classId),
              eq(bellSchedule.dayPattern, "WEEKDAY"),
            ),
            orderBy: [asc(bellSchedule.periodNumber)],
          }),
          tx.query.rooms.findMany({
            where: and(
              eq(rooms.schoolId, schoolId),
              eq(rooms.isActive, true),
              isNull(rooms.deletedAt),
            ),
          }),
          tx.query.classes.findMany({
            where: and(
              eq(classes.schoolId, schoolId),
              eq(classes.academicYearId, cfg.academicYearId),
              eq(classes.isActive, true),
              isNull(classes.deletedAt),
            ),
          }),
          tx.query.sections.findMany({
            where: and(
              eq(sections.schoolId, schoolId),
              eq(sections.isActive, true),
              isNull(sections.deletedAt),
            ),
          }),
          tx.query.classSubjects.findMany({
            where: eq(classSubjects.schoolId, schoolId),
          }),
          tx.query.sectionSubjectTeachers.findMany({
            where: and(
              eq(sectionSubjectTeachers.schoolId, schoolId),
              eq(sectionSubjectTeachers.isActive, true),
            ),
          }),
          tx.query.subjects.findMany({
            where: and(
              eq(subjects.schoolId, schoolId),
              eq(subjects.isActive, true),
              isNull(subjects.deletedAt),
            ),
          }),
          tx.query.users.findMany({
            where: eq(users.schoolId, schoolId),
            columns: {
              id: true,
              email: true,
            },
          }),
        ]);

      const classMap = new Map(classRows.map((c) => [c.id, c]));
      const subjMap = new Map(subjRows.map((s) => [s.id, s]));
      const userMap = new Map(
        userRows.map((u) => [u.id, u.email]),
      );

      const sstBySecAndCs = new Map<string, typeof sstRows[number]>();
      for (const s of sstRows) {
        sstBySecAndCs.set(`${s.sectionId}:${s.classSubjectId}`, s);
      }

      const requirements: SolverRequirement[] = [];
      for (const sec of sectionRows) {
        const cls = classMap.get(sec.classId);
        if (!cls) continue;
        const classSubjs = csRows.filter((cs) => cs.classId === cls.id);
        for (const cs of classSubjs) {
          const subj = subjMap.get(cs.subjectId);
          if (!subj) continue;
          const sst = sstBySecAndCs.get(`${sec.id}:${cs.id}`);
          const teacherId = sst?.teacherId || cs.assignedTeacherId || "";
          const periodsPerWeek = sst?.periodsPerWeek ?? cs.periodsPerWeek;
          if (periodsPerWeek <= 0) continue;

          const reqLab =
            cs.requiredLabCategory !== "NONE"
              ? cs.requiredLabCategory
              : subj.requiredLabCategory;

          requirements.push({
            sectionId: sec.id,
            sectionName: sec.name,
            classId: cls.id,
            className: cls.displayName,
            subjectId: subj.id,
            subjectName: subj.name,
            subjectCode: subj.code,
            subjectType: subj.subjectType,
            requiredLabCategory: reqLab,
            electiveBlockGroup: cs.electiveBlockGroup ?? null,
            teacherId,
            teacherName: teacherId ? userMap.get(teacherId) || "Teacher" : "Unassigned",
            defaultRoomId: sec.roomId ?? null,
            periodsPerWeek,
          });
        }
      }

      const weekdays = (
        Array.isArray(cfg.weekdays) && cfg.weekdays.length > 0
          ? cfg.weekdays
          : ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY"]
      ) as TimetableWeekday[];

      const constraints: TimetableConstraintsInput = {
        ...DEFAULT_TIMETABLE_CONSTRAINTS,
        ...((cfg.constraints as Record<string, unknown>) || {}),
      };

      return {
        weekdays,
        bellPeriods: bellRows.map((b) => ({
          periodNumber: b.periodNumber,
          name: b.name,
          startTime: String(b.startTime).slice(0, 5),
          endTime: String(b.endTime).slice(0, 5),
          periodType: b.periodType,
        })),
        rooms: roomRows.map((r) => ({
          id: r.id,
          code: r.code,
          name: r.name,
          roomType: r.roomType,
          labCategory: r.labCategory,
        })),
        requirements,
        constraints,
      } satisfies SolverInput;
    });

    const output = solveTimetable(solverInput);
    const hasHardError = output.diagnostics.some((d) => d.severity === "ERROR") &&
      output.totalPlacedSlots === 0;

    const status = hasHardError ? "FAILED" : "DRAFT_READY";

    const updated = await withTenant(schoolId, async (tx) => {
      const [row] = await tx
        .update(timetableGenerationRuns)
        .set({
          status,
          qualityScore: String(output.qualityScore),
          draftSlots: output.placedSlots,
          conflicts: {
            unplaced: output.unplacedConflicts,
            diagnostics: output.diagnostics,
            totalRequiredSlots: output.totalRequiredSlots,
            totalPlacedSlots: output.totalPlacedSlots,
            stepsUsed: output.stepsUsed,
            abortedEarly: output.abortedEarly,
            manuallyEdited: false,
          },
          generatedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(timetableGenerationRuns.id, run.id),
            eq(timetableGenerationRuns.schoolId, schoolId),
          ),
        )
        .returning();
      return row;
    });

    return { run: updated, output };
  } catch (err) {
    await withTenant(schoolId, async (tx) => {
      await tx
        .update(timetableGenerationRuns)
        .set({
          status: "FAILED",
          conflicts: {
            error: err instanceof Error ? err.message : "Generation failed",
          },
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(timetableGenerationRuns.id, run.id),
            eq(timetableGenerationRuns.schoolId, schoolId),
          ),
        );
    });
    throw err;
  }
}

/**
 * Lightweight status/diagnostics fetch — excludes draftSlots payload.
 */
export async function getTimetableRunStatus(schoolId: string, runId: string) {
  return withTenant(schoolId, async (tx) => {
    const run = await tx.query.timetableGenerationRuns.findFirst({
      where: and(
        eq(timetableGenerationRuns.id, runId),
        eq(timetableGenerationRuns.schoolId, schoolId),
      ),
      columns: {
        id: true,
        configId: true,
        status: true,
        qualityScore: true,
        conflicts: true,
        timetableVersion: true,
        generatedAt: true,
        publishedAt: true,
        publishedById: true,
        createdAt: true,
      },
    });
    if (!run) throw new Error("NOT_FOUND: Timetable generation run not found.");
    return run;
  });
}

export async function getTimetableDraftGrid(
  schoolId: string,
  runId: string,
  sectionId?: string,
) {
  return withTenant(schoolId, async (tx) => {
    const run = await tx.query.timetableGenerationRuns.findFirst({
      where: and(
        eq(timetableGenerationRuns.id, runId),
        eq(timetableGenerationRuns.schoolId, schoolId),
      ),
    });
    if (!run) throw new Error("NOT_FOUND: Timetable generation run not found.");
    const allSlots = (Array.isArray(run.draftSlots) ? run.draftSlots : []) as DraftSlot[];
    const slots = sectionId
      ? allSlots.filter((s) => s.sectionId === sectionId)
      : allSlots;
    return {
      runId: run.id,
      status: run.status,
      timetableVersion: run.timetableVersion,
      qualityScore: run.qualityScore,
      conflicts: run.conflicts,
      slots,
    };
  });
}

/**
 * Atomically publishes a DRAFT_READY run to `timetable_periods` inside one transaction:
 * - Acquires pg_advisory_xact_lock(hashtext(`${schoolId}:timetable_publish:${academicYearId}`))
 * - Verifies no teacher/room collision against remaining active sections if publishing a subset
 * - Deactivates existing active rows for target sections (`isActive = false`)
 * - Inserts new active rows (`isActive = true`, `timetableVersion`)
 * - Marks run `PUBLISHED`, updates config `APPLIED`, writes `audit_logs` + `TimetablePublishedEvent`
 */
export async function publishTimetableRun(
  schoolId: string,
  runId: string,
  actor: { userId: string; email: string; role: string },
  options?: { sectionIds?: string[] | undefined },
) {
  if (!["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"].includes(actor.role)) {
    throw new Error("FORBIDDEN: Only School Admin or Principal may publish a timetable.");
  }

  return withTenant(schoolId, async (tx) => {
    const run = await tx.query.timetableGenerationRuns.findFirst({
      where: and(
        eq(timetableGenerationRuns.id, runId),
        eq(timetableGenerationRuns.schoolId, schoolId),
      ),
    });
    if (!run) throw new Error("NOT_FOUND: Timetable generation run not found.");
    if (run.status !== "DRAFT_READY") {
      throw new Error(`CONFLICT: Run status is ${run.status}, expected DRAFT_READY.`);
    }

    const cfg = await tx.query.timetableGenerationConfigs.findFirst({
      where: and(
        eq(timetableGenerationConfigs.id, run.configId),
        eq(timetableGenerationConfigs.schoolId, schoolId),
      ),
    });
    if (!cfg) throw new Error("NOT_FOUND: Parent generation config not found.");

    const lockKey = `${schoolId}:timetable_publish:${cfg.academicYearId}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);

    const allSlots = (Array.isArray(run.draftSlots) ? run.draftSlots : []) as DraftSlot[];
    const targetSectionIds = options?.sectionIds?.length
      ? Array.from(new Set(options.sectionIds))
      : Array.from(new Set(allSlots.map((s) => s.sectionId)));

    const slotsToPublish = allSlots.filter((s) =>
      targetSectionIds.includes(s.sectionId),
    );

    if (slotsToPublish.length === 0) {
      throw new Error("CONFLICT: Draft contains zero slots for target sections.");
    }

    // If publishing a subset of sections, verify no teacher/room collision against remaining active sections (time-interval overlap)
    if (options?.sectionIds?.length) {
      const activeOthers = await tx.query.timetablePeriods.findMany({
        where: and(
          eq(timetablePeriods.schoolId, schoolId),
          eq(timetablePeriods.academicYearId, cfg.academicYearId),
          eq(timetablePeriods.isActive, true),
        ),
        columns: {
          sectionId: true,
          dayOfWeek: true,
          periodNumber: true,
          startTime: true,
          endTime: true,
          teacherId: true,
          roomId: true,
        },
      });

      const toMin = (t: string) => {
        const [h = 0, m = 0] = String(t).slice(0, 5).split(":").map(Number);
        return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
      };
      const slotOverlaps = (
        a: { startTime?: string | null; endTime?: string | null; periodNumber: number },
        b: { startTime?: string | null; endTime?: string | null; periodNumber: number },
      ) => {
        if (a.startTime && a.endTime && b.startTime && b.endTime) {
          return toMin(a.startTime) < toMin(b.endTime) && toMin(b.startTime) < toMin(a.endTime);
        }
        return a.periodNumber === b.periodNumber;
      };

      const remainingOthers = activeOthers.filter((row) => !targetSectionIds.includes(row.sectionId));

      for (const s of slotsToPublish) {
        const tClash = remainingOthers.find(
          (row) =>
            row.dayOfWeek === s.dayOfWeek &&
            row.teacherId === s.teacherId &&
            slotOverlaps(row, s),
        );
        if (tClash) {
          throw new Error(
            `CONFLICT: Subset publish collides with teacher ${s.teacherName} on ${s.dayOfWeek} P${s.periodNumber}.`,
          );
        }
        if (s.roomId) {
          const rClash = remainingOthers.find(
            (row) =>
              row.dayOfWeek === s.dayOfWeek &&
              row.roomId === s.roomId &&
              slotOverlaps(row, s),
          );
          if (rClash) {
            throw new Error(
              `CONFLICT: Subset publish collides with room ${s.roomNumber || s.roomId} on ${s.dayOfWeek} P${s.periodNumber}.`,
            );
          }
        }
      }
    }

    const now = new Date();
    if (targetSectionIds.length > 0) {
      await tx
        .update(timetablePeriods)
        .set({ isActive: false, updatedAt: now })
        .where(
          and(
            eq(timetablePeriods.schoolId, schoolId),
            eq(timetablePeriods.academicYearId, cfg.academicYearId),
            eq(timetablePeriods.isActive, true),
            inArray(timetablePeriods.sectionId, targetSectionIds),
          ),
        );
    }

    await tx.insert(timetablePeriods).values(
      slotsToPublish.map((s) => ({
        schoolId,
        sectionId: s.sectionId,
        academicYearId: cfg.academicYearId,
        dayOfWeek: s.dayOfWeek,
        periodNumber: s.periodNumber,
        startTime: s.startTime,
        endTime: s.endTime,
        periodType: s.periodType,
        subjectId: s.subjectId,
        teacherId: s.teacherId,
        roomId: s.roomId,
        roomNumber: s.roomNumber,
        isManualOverride: false,
        timetableVersion: run.timetableVersion,
        electiveBlockGroup: s.electiveBlockGroup,
        isActive: true,
      })),
    );

    const [publishedRun] = await tx
      .update(timetableGenerationRuns)
      .set({
        status: "PUBLISHED",
        publishedAt: now,
        publishedById: actor.userId,
        updatedAt: now,
      })
      .where(
        and(
          eq(timetableGenerationRuns.id, run.id),
          eq(timetableGenerationRuns.schoolId, schoolId),
        ),
      )
      .returning();

    await tx
      .update(timetableGenerationConfigs)
      .set({ status: "APPLIED", updatedAt: now })
      .where(
        and(
          eq(timetableGenerationConfigs.id, cfg.id),
          eq(timetableGenerationConfigs.schoolId, schoolId),
        ),
      );

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "timetable_generation_runs",
      recordId: run.id,
      purposeId: "timetable_generation_publish",
      ipAddress: "0.0.0.0",
      userAgent: "TimetableGenerator",
      metadata: {
        action: "PUBLISH_TIMETABLE",
        timetableVersion: run.timetableVersion,
        sectionsCount: targetSectionIds.length,
        slotsPublished: slotsToPublish.length,
        effectiveFrom: cfg.effectiveFrom,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: run.id,
      eventType: "TimetablePublishedEvent",
      payload: {
        runId: run.id,
        configId: cfg.id,
        academicYearId: cfg.academicYearId,
        timetableVersion: run.timetableVersion,
        sectionsCount: targetSectionIds.length,
        effectiveFrom: String(cfg.effectiveFrom),
      },
      status: "PENDING",
    });

    return {
      run: publishedRun,
      sectionsCount: targetSectionIds.length,
      slotsPublished: slotsToPublish.length,
      effectiveFrom: String(cfg.effectiveFrom),
    };
  });
}

/**
 * Date-aware free teacher lookup:
 * Evaluates recurring active `timetable_periods` + date-specific approved `leave_requests`
 * + `timetable_substitutions` + `academic_calendar_events` holidays.
 */
export async function getFreeTeachers(
  schoolId: string,
  date: string,
  periodNumber: number,
) {
  const dayOfWeek = getDayOfWeek(date);
  if (!dayOfWeek) {
    return { date, dayOfWeek: null, isHoliday: true, freeTeachers: [] };
  }

  return withTenant(schoolId, async (tx) => {
    const holiday = await tx.query.academicCalendarEvents.findFirst({
      where: and(
        eq(academicCalendarEvents.schoolId, schoolId),
        eq(academicCalendarEvents.isActive, true),
        eq(academicCalendarEvents.eventType, "HOLIDAY"),
        lte(academicCalendarEvents.startDate, date),
        gte(academicCalendarEvents.endDate, date),
      ),
      columns: { id: true, title: true },
    });

    if (holiday) {
      return {
        date,
        dayOfWeek,
        isHoliday: true,
        holidayTitle: holiday.title,
        freeTeachers: [],
      };
    }

    const teacherRoleRows = await tx
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(and(eq(userRoles.schoolId, schoolId), eq(roles.name, "TEACHER")));

    const teacherIds = Array.from(new Set(teacherRoleRows.map((r) => r.userId)));
    if (teacherIds.length === 0) {
      return { date, dayOfWeek, isHoliday: false, freeTeachers: [] };
    }

    const dayStart = new Date(`${date}T00:00:00.000Z`);
    const dayEnd = new Date(`${date}T23:59:59.999Z`);

    const [teacherUsers, staffRows, activePeriods, approvedLeaves, subs] =
      await Promise.all([
        tx.query.users.findMany({
          where: and(eq(users.schoolId, schoolId), inArray(users.id, teacherIds)),
          columns: {
            id: true,
            email: true,
          },
        }),
        tx.query.staff.findMany({
          where: and(
            eq(staff.schoolId, schoolId),
            inArray(staff.userId, teacherIds),
          ),
          columns: { id: true, userId: true },
        }),
        tx.query.timetablePeriods.findMany({
          where: and(
            eq(timetablePeriods.schoolId, schoolId),
            eq(timetablePeriods.isActive, true),
            eq(timetablePeriods.dayOfWeek, dayOfWeek),
            eq(timetablePeriods.periodNumber, periodNumber),
          ),
          columns: { id: true, teacherId: true },
        }),
        tx.query.leaveRequests.findMany({
          where: and(
            eq(leaveRequests.schoolId, schoolId),
            eq(leaveRequests.status, "HR_APPROVED"),
            lte(leaveRequests.startDate, dayEnd),
            gte(leaveRequests.endDate, dayStart),
          ),
          columns: { staffId: true },
        }),
        tx.query.timetableSubstitutions.findMany({
          where: and(
            eq(timetableSubstitutions.schoolId, schoolId),
            eq(timetableSubstitutions.date, date),
          ),
          columns: {
            timetablePeriodId: true,
            substituteTeacherId: true,
            status: true,
          },
        }),
      ]);

    const staffToUser = new Map<string, string>();
    for (const s of staffRows) {
      if (s.userId) staffToUser.set(s.id, s.userId);
    }

    const onLeaveUsers = new Set<string>();
    for (const l of approvedLeaves) {
      const uid = staffToUser.get(l.staffId);
      if (uid) onLeaveUsers.add(uid);
    }

    const busyTeachers = new Set<string>();
    const periodIdsAtSlot = new Set(activePeriods.map((p) => p.id));
    for (const p of activePeriods) {
      if (p.teacherId) busyTeachers.add(p.teacherId);
    }
    for (const sub of subs) {
      if (
        sub.status !== "CANCELLED" &&
        sub.substituteTeacherId &&
        periodIdsAtSlot.has(sub.timetablePeriodId)
      ) {
        busyTeachers.add(sub.substituteTeacherId);
      }
    }

    const freeTeachers = teacherUsers
      .filter((u) => !busyTeachers.has(u.id) && !onLeaveUsers.has(u.id))
      .map((u) => ({
        userId: u.id,
        email: u.email,
        name: u.email,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return { date, dayOfWeek, isHoliday: false, freeTeachers };
  });
}

export async function getTeacherWeeklyTimetable(
  schoolId: string,
  teacherId: string,
  date?: string,
) {
  const targetDate = date || new Date().toISOString().slice(0, 10);
  return withTenant(schoolId, async (tx) => {
    const [periods, bellRows, subs, sectionRows, classRows, subjRows] =
      await Promise.all([
        tx.query.timetablePeriods.findMany({
          where: and(
            eq(timetablePeriods.schoolId, schoolId),
            eq(timetablePeriods.teacherId, teacherId),
            eq(timetablePeriods.isActive, true),
          ),
          orderBy: [asc(timetablePeriods.periodNumber)],
        }),
        tx.query.bellSchedule.findMany({
          where: and(
            eq(bellSchedule.schoolId, schoolId),
            eq(bellSchedule.isActive, true),
          ),
          orderBy: [asc(bellSchedule.periodNumber)],
        }),
        tx.query.timetableSubstitutions.findMany({
          where: and(
            eq(timetableSubstitutions.schoolId, schoolId),
            eq(timetableSubstitutions.date, targetDate),
          ),
        }),
        tx.query.sections.findMany({
          where: eq(sections.schoolId, schoolId),
          columns: { id: true, name: true, classId: true },
        }),
        tx.query.classes.findMany({
          where: eq(classes.schoolId, schoolId),
          columns: { id: true, displayName: true },
        }),
        tx.query.subjects.findMany({
          where: eq(subjects.schoolId, schoolId),
          columns: { id: true, name: true, code: true },
        }),
      ]);

    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
    const secMap = new Map(
      sectionRows.map((s) => [
        s.id,
        `${classMap.get(s.classId) || ""} ${s.name}`.trim(),
      ]),
    );
    const subjMap = new Map(subjRows.map((s) => [s.id, s]));

    const mySubs = subs.filter(
      (s) =>
        s.status !== "CANCELLED" &&
        (s.substituteTeacherId === teacherId || s.originalTeacherId === teacherId),
    );

    return {
      targetDate,
      bellSchedule: bellRows,
      periods: periods.map((p) => ({
        id: p.id,
        dayOfWeek: p.dayOfWeek,
        periodNumber: p.periodNumber,
        startTime: String(p.startTime).slice(0, 5),
        endTime: String(p.endTime).slice(0, 5),
        sectionName: secMap.get(p.sectionId) || "Section",
        subjectName: p.subjectId ? subjMap.get(p.subjectId)?.name || "Subject" : "Free",
        subjectCode: p.subjectId ? subjMap.get(p.subjectId)?.code || "" : "",
        roomNumber: p.roomNumber,
      })),
      substitutions: mySubs,
    };
  });
}
