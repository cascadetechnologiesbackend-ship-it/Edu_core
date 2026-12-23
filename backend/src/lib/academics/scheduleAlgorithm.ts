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
  dayOfWeek: number;
  periodNumber: number;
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
  overflowSubjects: {
    subjectId: string;
    subjectName: string;
    remainingPeriods: number;
  }[];
}

export interface TimetableClash {
  type: "TEACHER_DOUBLE_BOOKING" | "ROOM_OVERLAP" | "CLASS_CONCURRENT";
  dayOfWeek: number;
  periodNumber: number;
  conflictingEntityId: string;
  conflictingEntityName: string;
  message: string;
}

export function validateWorkloadFit(params: {
  workingDaysCount: number;
  instructionPeriodsPerDay: number;
  subjects: SubjectWorkloadInput[];
  totalAvailableSlots?: number | undefined;
}): WorkloadFitResult {
  const { workingDaysCount, instructionPeriodsPerDay, subjects, totalAvailableSlots } =
    params;

  const availableWeeklyPeriods =
    totalAvailableSlots !== undefined
      ? Math.max(0, totalAvailableSlots)
      : Math.max(0, workingDaysCount * instructionPeriodsPerDay);
  const totalRequiredPeriods = subjects.reduce(
    (sum, s) => sum + Math.max(0, s.weeklyPeriods || 0),
    0,
  );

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

export function generateDeterministicSchedule(params: {
  workingDays: number[];
  instructionPeriodsPerDay: number;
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

  for (const slot of existingSlots) {
    if (slot.isManualOverride) {
      slotsMap.set(`${slot.dayOfWeek}-${slot.periodNumber}`, slot);
    }
  }

  const remainingQuota = new Map<
    string,
    { subject: SubjectWorkloadInput; count: number }
  >();
  for (const s of subjects) {
    const manuallyAssigned = existingSlots.filter(
      (slot) => slot.isManualOverride && slot.subjectId === s.id,
    ).length;
    const needed = Math.max(0, s.weeklyPeriods - manuallyAssigned);
    if (needed > 0) {
      remainingQuota.set(s.id, { subject: s, count: needed });
    }
  }

  const sortedSubjects = Array.from(remainingQuota.values()).sort(
    (a, b) => b.count - a.count,
  );
  const dailySubjectCount = new Map<string, number>();

  const maxSlotCount = dayPeriodNumbers
    ? Math.max(0, ...workingDays.map((d) => (dayPeriodNumbers[d] ?? []).length))
    : instructionPeriodsPerDay;

  for (let slotIdx = 0; slotIdx < maxSlotCount; slotIdx++) {
    for (const day of workingDays) {
      const period = dayPeriodNumbers ? dayPeriodNumbers[day]?.[slotIdx] : slotIdx + 1;
      if (period === undefined) continue;
      const key = `${day}-${period}`;
      if (slotsMap.has(key)) continue;

      let assignedSubject: SubjectWorkloadInput | null = null;
      for (const item of sortedSubjects) {
        if (item.count <= 0) continue;
        const dayKey = `${day}-${item.subject.id}`;
        const countToday = dailySubjectCount.get(dayKey) || 0;
        if (countToday >= 2) continue;

        const prevPeriod = dayPeriodNumbers
          ? slotIdx > 0
            ? dayPeriodNumbers[day]?.[slotIdx - 1]
            : undefined
          : period > 1
            ? period - 1
            : undefined;
        if (prevPeriod !== undefined) {
          const prevSlot = slotsMap.get(`${day}-${prevPeriod}`);
          if (
            prevSlot &&
            prevSlot.subjectId === item.subject.id &&
            !item.subject.isLabOrPractical
          ) {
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

  const overflowSubjects: {
    subjectId: string;
    subjectName: string;
    remainingPeriods: number;
  }[] = [];
  for (const item of sortedSubjects) {
    if (item.count > 0) {
      overflowSubjects.push({
        subjectId: item.subject.id,
        subjectName: item.subject.name,
        remainingPeriods: item.count,
      });
    }
  }

  const slots = Array.from(slotsMap.values()).sort((a, b) =>
    a.dayOfWeek !== b.dayOfWeek
      ? a.dayOfWeek - b.dayOfWeek
      : a.periodNumber - b.periodNumber,
  );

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
  a: {
    dayOfWeek: number;
    periodNumber: number;
    startTime?: string | null | undefined;
    endTime?: string | null | undefined;
  },
  b: {
    dayOfWeek: number;
    periodNumber: number;
    startTime?: string | null | undefined;
    endTime?: string | null | undefined;
  },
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

export function checkScheduleClashes(
  slots: {
    dayOfWeek: number;
    periodNumber: number;
    startTime?: string | null | undefined;
    endTime?: string | null | undefined;
    classId: string;
    teacherId?: string | null | undefined;
    roomId?: string | null | undefined;
  }[],
): TimetableClash[] {
  const clashes: TimetableClash[] = [];
  type PlacedSlot = (typeof slots)[number];
  const teacherSlots = new Map<string, PlacedSlot[]>();
  const roomSlots = new Map<string, PlacedSlot[]>();

  for (const slot of slots) {
    if (slot.teacherId) {
      const list = teacherSlots.get(slot.teacherId) || [];
      const conflict = list.find(
        (prev) => prev.classId !== slot.classId && slotsConflict(prev, slot),
      );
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

    if (slot.roomId) {
      const list = roomSlots.get(slot.roomId) || [];
      const conflict = list.find(
        (prev) => prev.classId !== slot.classId && slotsConflict(prev, slot),
      );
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
