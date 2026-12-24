/**
 * Timetable Engine & Workload Feasibility Validator (Sprint S20)
 *
 * Implements:
 * 1. Mathematical Workload Fit Verification (∑ periods ≤ workingDays × instructionPeriods)
 * 2. Deterministic Provisional Schedule Generation for School Digital Twins
 * 3. Teacher and Room Clash Detection
 * 4. Manual Customisation Preservation
 */

export interface SubjectWorkloadInput {
  id: string;
  name: string;
  code?: string | undefined;
  weeklyPeriods: number;
  isLabOrPractical?: boolean | undefined;
}

export interface WorkloadFitResult {
  fits: boolean;
  totalRequiredPeriods: number;
  availableWeeklyPeriods: number;
  slackOrDeficit: number;
  message: string;
  subjectBreakdown: {
    subjectId: string;
    subjectName: string;
    weeklyPeriods: number;
    percentageOfSchedule: number;
  }[];
}

export interface ScheduleSlot {
  dayOfWeek: number; // 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
  periodNumber: number; // 1 to periodsPerDay
  subjectId: string;
  subjectName: string;
  teacherId?: string | undefined;
  roomId?: string | undefined;
  isManualOverride?: boolean | undefined;
}

export interface GeneratedScheduleResult {
  success: boolean;
  message: string;
  slots: ScheduleSlot[];
  unassignedPeriodsCount: number;
  overflowSubjects: { subjectId: string; subjectName: string; remainingPeriods: number }[];
}

export interface TimetableClash {
  type: "TEACHER_DOUBLE_BOOKING" | "ROOM_OVERLAP" | "CLASS_CONCURRENT";
  dayOfWeek: number;
  periodNumber: number;
  conflictingEntityId: string;
  conflictingEntityName: string;
  message: string;
}

/**
 * Validates whether the configured subject period requirements fit within available weekly bell periods.
 */
export function validateWorkloadFit(params: {
  workingDaysCount: number;
  instructionPeriodsPerDay: number;
  subjects: SubjectWorkloadInput[];
  totalAvailableSlots?: number | undefined;
}): WorkloadFitResult {
  const { workingDaysCount, instructionPeriodsPerDay, subjects, totalAvailableSlots } = params;

  const availableWeeklyPeriods =
    totalAvailableSlots !== undefined
      ? Math.max(0, totalAvailableSlots)
      : Math.max(0, workingDaysCount * instructionPeriodsPerDay);
  const totalRequiredPeriods = subjects.reduce((sum, s) => sum + Math.max(0, s.weeklyPeriods || 0), 0);

  const slackOrDeficit = availableWeeklyPeriods - totalRequiredPeriods;
  const fits = totalRequiredPeriods <= availableWeeklyPeriods;

  const subjectBreakdown = subjects.map((s) => ({
    subjectId: s.id,
    subjectName: s.name,
    weeklyPeriods: s.weeklyPeriods,
    percentageOfSchedule:
      availableWeeklyPeriods > 0
        ? Math.round((s.weeklyPeriods / availableWeeklyPeriods) * 100)
        : 0,
  }));

  const message = fits
    ? `Schedule feasible: ${totalRequiredPeriods} required periods fit inside ${availableWeeklyPeriods} available periods (${slackOrDeficit} slack/free periods).`
    : `Workload deficit: ${totalRequiredPeriods} periods requested exceeds available ${availableWeeklyPeriods} periods by ${Math.abs(slackOrDeficit)} periods. Reduce weekly periods or increase days/periods per day.`;

  return {
    fits,
    totalRequiredPeriods,
    availableWeeklyPeriods,
    slackOrDeficit,
    message,
    subjectBreakdown,
  };
}

/**
 * Deterministically generates a provisional weekly timetable without exceeding period capacities.
 * Distributes subjects evenly across days to avoid fatigue (max 2 periods of same subject per day).
 * Preserves pre-existing manual overrides.
 */
export function generateDeterministicSchedule(params: {
  workingDays: number[]; // e.g. [1, 2, 3, 4, 5, 6]
  instructionPeriodsPerDay: number; // e.g. 8
  subjects: SubjectWorkloadInput[];
  existingSlots?: ScheduleSlot[] | undefined;
  dayPeriodNumbers?: Record<number, number[]> | undefined;
}): GeneratedScheduleResult {
  const {
    workingDays,
    instructionPeriodsPerDay,
    subjects,
    existingSlots = [],
    dayPeriodNumbers,
  } = params;

  const slotsMap = new Map<string, ScheduleSlot>();

  // 1. Lock in manual overrides from existing slots
  for (const slot of existingSlots) {
    if (slot.isManualOverride) {
      const key = `${slot.dayOfWeek}-${slot.periodNumber}`;
      slotsMap.set(key, slot);
    }
  }

  // 2. Prepare remaining subject quotas
  const remainingQuota = new Map<string, { subject: SubjectWorkloadInput; count: number }>();
  for (const s of subjects) {
    // Subtract any already manually scheduled slots
    const manuallyAssigned = existingSlots.filter(
      (slot) => slot.isManualOverride && slot.subjectId === s.id
    ).length;

    const needed = Math.max(0, s.weeklyPeriods - manuallyAssigned);
    if (needed > 0) {
      remainingQuota.set(s.id, { subject: s, count: needed });
    }
  }

  // Sort subjects by workload descending (heaviest subjects first) for balanced dispersion
  const sortedSubjects = Array.from(remainingQuota.values()).sort(
    (a, b) => b.count - a.count
  );

  // Track daily subject frequencies to prevent > 2 of same subject on any day
  const dailySubjectCount = new Map<string, number>(); // key: `${dayOfWeek}-${subjectId}`

  // 3. Grid Assignment loop (Slot-Index-by-Slot-Index across workingDays, respecting actual bell periodNumbers)
  const maxSlotCount = dayPeriodNumbers
    ? Math.max(0, ...workingDays.map((d) => (dayPeriodNumbers[d] ?? []).length))
    : instructionPeriodsPerDay;

  for (let slotIdx = 0; slotIdx < maxSlotCount; slotIdx++) {
    for (const day of workingDays) {
      const period = dayPeriodNumbers ? dayPeriodNumbers[day]?.[slotIdx] : slotIdx + 1;
      if (period === undefined) {
        continue; // Half-day / shorter day ends earlier
      }
      const key = `${day}-${period}`;
      if (slotsMap.has(key)) {
        continue; // Already occupied by manual override
      }

      // Find best candidate subject for this slot
      let assignedSubject: SubjectWorkloadInput | null = null;

      for (const item of sortedSubjects) {
        if (item.count <= 0) continue;

        const dayKey = `${day}-${item.subject.id}`;
        const countToday = dailySubjectCount.get(dayKey) || 0;

        // Constraint: No more than 2 periods of same subject on any single day
        if (countToday >= 2) continue;

        // Constraint: Avoid assigning same subject in adjacent period unless it's a double practical/lab
        const prevPeriod = dayPeriodNumbers
          ? slotIdx > 0
            ? dayPeriodNumbers[day]?.[slotIdx - 1]
            : undefined
          : period > 1
            ? period - 1
            : undefined;
        if (prevPeriod !== undefined) {
          const prevKey = `${day}-${prevPeriod}`;
          const prevSlot = slotsMap.get(prevKey);
          if (prevSlot && prevSlot.subjectId === item.subject.id && !item.subject.isLabOrPractical) {
            continue;
          }
        }

        assignedSubject = item.subject;
        item.count--;
        dailySubjectCount.set(dayKey, countToday + 1);
        break;
      }

      if (assignedSubject) {
        slotsMap.set(key, {
          dayOfWeek: day,
          periodNumber: period,
          subjectId: assignedSubject.id,
          subjectName: assignedSubject.name,
          isManualOverride: false,
        });
      }
    }
  }

  // 4. Check for any remaining overflow subjects that could not fit
  const overflowSubjects: { subjectId: string; subjectName: string; remainingPeriods: number }[] = [];
  for (const item of sortedSubjects) {
    if (item.count > 0) {
      overflowSubjects.push({
        subjectId: item.subject.id,
        subjectName: item.subject.name,
        remainingPeriods: item.count,
      });
    }
  }

  const slots = Array.from(slotsMap.values()).sort((a, b) => {
    if (a.dayOfWeek !== b.dayOfWeek) return a.dayOfWeek - b.dayOfWeek;
    return a.periodNumber - b.periodNumber;
  });

  const totalGridSlots = workingDays.length * instructionPeriodsPerDay;
  const unassignedPeriodsCount = totalGridSlots - slots.length;

  return {
    success: overflowSubjects.length === 0,
    message:
      overflowSubjects.length === 0
        ? `Deterministic timetable generated successfully (${slots.length} periods mapped).`
        : `Timetable generated with ${overflowSubjects.length} overflowing subjects that could not fit into the available grid.`,
    slots,
    unassignedPeriodsCount,
    overflowSubjects,
  };
}

function toMins(t?: string | null): number | null {
  if (!t) return null;
  const parts = t.split(":").map(Number);
  if (parts.length < 2 || Number.isNaN(parts[0]) || Number.isNaN(parts[1])) return null;
  return (parts[0] || 0) * 60 + (parts[1] || 0);
}

function slotsConflict(
  a: { dayOfWeek: number; periodNumber: number; startTime?: string | null | undefined; endTime?: string | null | undefined },
  b: { dayOfWeek: number; periodNumber: number; startTime?: string | null | undefined; endTime?: string | null | undefined },
): boolean {
  if (a.dayOfWeek !== b.dayOfWeek) return false;
  const aS = toMins(a.startTime);
  const aE = toMins(a.endTime);
  const bS = toMins(b.startTime);
  const bE = toMins(b.endTime);
  if (aS !== null && aE !== null && bS !== null && bE !== null) {
    return aS < bE && bS < aE;
  }
  return a.periodNumber === b.periodNumber;
}

/**
 * Validates timetable periods for teacher or room concurrency clashes
 * using time-interval overlap when startTime/endTime are provided.
 */
export function checkScheduleClashes(
  slots: {
    dayOfWeek: number;
    periodNumber: number;
    startTime?: string | null | undefined;
    endTime?: string | null | undefined;
    classId: string;
    teacherId?: string | null | undefined;
    roomId?: string | null | undefined;
  }[]
): TimetableClash[] {
  const clashes: TimetableClash[] = [];
  type PlacedSlot = (typeof slots)[number];
  const teacherSlots = new Map<string, PlacedSlot[]>();
  const roomSlots = new Map<string, PlacedSlot[]>();

  for (const slot of slots) {
    // 1. Teacher double-booking check
    if (slot.teacherId) {
      const list = teacherSlots.get(slot.teacherId) || [];
      const conflict = list.find((prev) => prev.classId !== slot.classId && slotsConflict(prev, slot));
      if (conflict) {
        clashes.push({
          type: "TEACHER_DOUBLE_BOOKING",
          dayOfWeek: slot.dayOfWeek,
          periodNumber: slot.periodNumber,
          conflictingEntityId: slot.teacherId,
          conflictingEntityName: `Teacher ${slot.teacherId}`,
          message: `Teacher is double-booked on Day ${slot.dayOfWeek}, Period ${slot.periodNumber} across classes.`,
        });
      } else {
        list.push(slot);
        teacherSlots.set(slot.teacherId, list);
      }
    }

    // 2. Room double-booking check
    if (slot.roomId) {
      const list = roomSlots.get(slot.roomId) || [];
      const conflict = list.find((prev) => prev.classId !== slot.classId && slotsConflict(prev, slot));
      if (conflict) {
        clashes.push({
          type: "ROOM_OVERLAP",
          dayOfWeek: slot.dayOfWeek,
          periodNumber: slot.periodNumber,
          conflictingEntityId: slot.roomId,
          conflictingEntityName: `Room ${slot.roomId}`,
          message: `Room ${slot.roomId} is assigned simultaneously to multiple classes on Day ${slot.dayOfWeek}, Period ${slot.periodNumber}.`,
        });
      } else {
        list.push(slot);
        roomSlots.set(slot.roomId, list);
      }
    }
  }

  return clashes;
}

export interface SelectableTeacher {
  id: string;
  email: string;
  name?: string | undefined;
  displayName?: string | undefined;
  employeeCode?: string | undefined;
  designationName?: string | undefined;
  departmentName?: string | undefined;
  qualification?: string | null | undefined;
  isOnLeave?: boolean | undefined;
}

const TEACHER_SUBJECT_SYNONYMS: Record<string, string[]> = {
  math: ["math", "maths", "mathematics", "b.sc", "m.sc", "pcm"],
  english: ["english", "eng", "literature", "b.a", "m.a"],
  hindi: ["hindi", "hin", "b.a", "m.a"],
  science: ["science", "sci", "physics", "chemistry", "biology", "evs", "b.sc", "m.sc"],
  evs: ["evs", "environmental", "science", "primary", "prt"],
  social: ["social", "sst", "history", "geography", "civics", "economics", "b.a", "m.a"],
  computer: ["computer", "cs", "ict", "it", "bca", "mca", "b.tech"],
  art: ["art", "craft", "drawing", "music", "dance"],
  pe: ["pe", "pt", "physical", "sports", "yoga", "b.p.ed", "m.p.ed"],
};

function getWingSpecFromGrade(gradeLevel?: string | null): {
  key: "PRE_PRIMARY" | "PRIMARY" | "MIDDLE" | "SECONDARY" | "ALL";
  label: string;
  pattern: RegExp | null;
} {
  if (!gradeLevel) return { key: "ALL", label: "All Wings", pattern: null };
  const g = gradeLevel.toUpperCase().trim();
  if (g.includes("NURSERY") || g.includes("LKG") || g.includes("UKG") || g.includes("PRE")) {
    return {
      key: "PRE_PRIMARY",
      label: "Pre-Primary Wing",
      pattern: /\b(ntt|ecce|kindergarten|pre[- ]?primary|nursery|foundational|montessori)\b/i,
    };
  }
  const m = g.match(/^(?:CLASS|GRADE)[_\s-]*(\d+)/);
  const num = m ? Number(m[1]) : 0;
  if (num >= 1 && num <= 5) {
    return {
      key: "PRIMARY",
      label: "Primary Wing",
      pattern: /\b(prt|primary)\b/i,
    };
  }
  if (num >= 6 && num <= 8) {
    return {
      key: "MIDDLE",
      label: "Middle Wing",
      pattern: /\b(tgt|middle|upper primary)\b/i,
    };
  }
  if (num >= 9 && num <= 12) {
    return {
      key: "SECONDARY",
      label: num >= 11 ? "Senior Secondary Wing" : "Secondary Wing",
      pattern: num >= 11
        ? /\b(pgt|senior|sr\.?\s*sec|secondary|lecturer)\b/i
        : /\b(tgt|pgt|secondary|high school)\b/i,
    };
  }
  return { key: "ALL", label: "All Wings", pattern: null };
}

function matchesTeacherSubject(teacher: SelectableTeacher, subjectName?: string | null): boolean {
  if (!subjectName) return false;
  const hay = `${teacher.qualification || ""} ${teacher.designationName || ""} ${teacher.departmentName || ""}`.toLowerCase();
  const sLower = subjectName.toLowerCase();
  for (const [, syns] of Object.entries(TEACHER_SUBJECT_SYNONYMS)) {
    if (syns.some((kw) => sLower.includes(kw))) {
      return syns.some((kw) => hay.includes(kw));
    }
  }
  const tokens = sLower.split(/\s+/).filter((w) => w.length >= 3);
  return tokens.some((tok) => hay.includes(tok));
}

export function groupTeachersForSelect<T extends SelectableTeacher>(params: {
  teachers: T[];
  gradeLevel?: string | null | undefined;
  subjectName?: string | null | undefined;
  showAllDepartments?: boolean | undefined;
  selectedTeacherId?: string | null | undefined;
}): {
  groups: Array<{ label: string; teachers: T[] }>;
  wingLabel: string;
  hasWingMatches: boolean;
  totalCount: number;
} {
  const { teachers, gradeLevel, subjectName, showAllDepartments = false, selectedTeacherId } = params;
  const wing = getWingSpecFromGrade(gradeLevel);

  const wingMatches: T[] = [];
  const otherTeachers: T[] = [];

  for (const t of teachers) {
    const profileText = `${t.departmentName || ""} ${t.designationName || ""}`;
    const isWingMatch = wing.pattern ? wing.pattern.test(profileText) : true;
    const isSelected = Boolean(selectedTeacherId && t.id === selectedTeacherId);
    if (isWingMatch || isSelected) {
      wingMatches.push(t);
    } else {
      otherTeachers.push(t);
    }
  }

  const hasWingMatches = Boolean(wing.pattern) && wingMatches.length > 0 && otherTeachers.length > 0;
  const pool = showAllDepartments || wingMatches.length === 0 ? teachers : wingMatches;

  const recommended: T[] = [];
  const byDept = new Map<string, T[]>();

  for (const t of pool) {
    const isSubjMatch = matchesTeacherSubject(t, subjectName);
    const isWing = wing.pattern ? wing.pattern.test(`${t.departmentName || ""} ${t.designationName || ""}`) : false;
    if ((subjectName && isSubjMatch && (!wing.pattern || isWing)) || (!subjectName && isWing && wingMatches.length > 0 && showAllDepartments)) {
      recommended.push(t);
    } else {
      const dept = (t.departmentName || "").trim() || "General Faculty";
      const list = byDept.get(dept) ?? [];
      list.push(t);
      byDept.set(dept, list);
    }
  }

  const groups: Array<{ label: string; teachers: T[] }> = [];
  if (recommended.length > 0) {
    const recLabel = subjectName
      ? `Recommended · ${wing.key === "ALL" ? subjectName : `${wing.label} · ${subjectName}`}`
      : `Recommended · ${wing.label}`;
    groups.push({ label: recLabel, teachers: recommended });
  }

  const sortedDepts = Array.from(byDept.entries()).sort(([a], [b]) => a.localeCompare(b));
  for (const [dept, list] of sortedDepts) {
    groups.push({ label: dept, teachers: list });
  }

  return {
    groups,
    wingLabel: wing.label,
    hasWingMatches,
    totalCount: teachers.length,
  };
}
