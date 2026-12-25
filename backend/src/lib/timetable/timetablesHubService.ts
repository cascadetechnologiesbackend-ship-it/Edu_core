import { TRPCError } from "@trpc/server";
import { and, asc, eq, isNull } from "drizzle-orm";
import {
  academicYears,
  bellSchedule,
  classes,
  classSubjects,
  rooms,
  schools,
  sections,
  subjects,
  timetablePeriods,
  timetableSubstitutions,
  users,
} from "@schoolmitra/database/schema";
import { withTenant } from "@schoolmitra/database/tenant";
import { getTeachersList } from "../academics/academicsCoreService";
import {
  getBellSchedulePageData,
  getSubstitutionsWorkbenchPageData,
  getTimetableGeneratorPageData,
} from "./timetableOperationsService";

export const TIMETABLES_HUB_READ_ROLES = new Set<string>([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "HR_MANAGER",
  "EXAM_COORDINATOR",
]);

export const TIMETABLES_HUB_WRITE_ROLES = new Set<string>([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
]);

export function assertTimetablesHubReadRole(role?: string | null): void {
  if (!role || !TIMETABLES_HUB_READ_ROLES.has(role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You do not have permission to access the Timetables hub.",
    });
  }
}

export interface TimetableSlotForClash {
  id: string;
  sectionId: string;
  classId: string;
  className: string;
  sectionName: string;
  subjectName: string;
  teacherId: string | null;
  teacherName: string | null;
  roomId: string | null;
  roomLabel: string | null;
  dayOfWeek: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
}

export interface TimetableClashItem {
  type: "TEACHER" | "ROOM";
  key: string;
  dayOfWeek: string;
  periodNumber: number;
  entityId: string;
  entityLabel: string;
  conflictingSections: Array<{
    slotId: string;
    classId: string;
    sectionId: string;
    label: string;
    subjectName: string;
  }>;
}

export interface TeacherLoadSummary {
  teacherId: string;
  teacherName: string;
  employeeCode: string | null;
  weeklyPeriods: number;
  byDay: Record<string, number>;
  slots: TimetableSlotForClash[];
}

/**
 * Pure clash detector scoped strictly to the provided active-year published slots.
 * Detects BOTH teacher double-bookings and shared room double-bookings.
 */
export function detectTimetableClashes(
  slots: TimetableSlotForClash[],
): { teacherClashes: TimetableClashItem[]; roomClashes: TimetableClashItem[] } {
  const byTeacherSlot = new Map<string, TimetableSlotForClash[]>();
  const byRoomSlot = new Map<string, TimetableSlotForClash[]>();

  for (const slot of slots) {
    if (slot.teacherId) {
      const k = `${slot.dayOfWeek}|${slot.periodNumber}|${slot.teacherId}`;
      const list = byTeacherSlot.get(k);
      if (list) list.push(slot);
      else byTeacherSlot.set(k, [slot]);
    }
    if (slot.roomId) {
      const k = `${slot.dayOfWeek}|${slot.periodNumber}|${slot.roomId}`;
      const list = byRoomSlot.get(k);
      if (list) list.push(slot);
      else byRoomSlot.set(k, [slot]);
    }
  }

  const teacherClashes: TimetableClashItem[] = [];
  for (const [key, list] of byTeacherSlot.entries()) {
    const distinctSections = new Set(list.map((s) => s.sectionId));
    if (distinctSections.size > 1) {
      const first = list[0]!;
      teacherClashes.push({
        type: "TEACHER",
        key,
        dayOfWeek: first.dayOfWeek,
        periodNumber: first.periodNumber,
        entityId: first.teacherId!,
        entityLabel: first.teacherName || "Teacher",
        conflictingSections: list.map((s) => ({
          slotId: s.id,
          classId: s.classId,
          sectionId: s.sectionId,
          label: `${s.className} - ${s.sectionName}`,
          subjectName: s.subjectName,
        })),
      });
    }
  }

  const roomClashes: TimetableClashItem[] = [];
  for (const [key, list] of byRoomSlot.entries()) {
    const distinctSections = new Set(list.map((s) => s.sectionId));
    if (distinctSections.size > 1) {
      const first = list[0]!;
      roomClashes.push({
        type: "ROOM",
        key,
        dayOfWeek: first.dayOfWeek,
        periodNumber: first.periodNumber,
        entityId: first.roomId!,
        entityLabel: first.roomLabel || "Room",
        conflictingSections: list.map((s) => ({
          slotId: s.id,
          classId: s.classId,
          sectionId: s.sectionId,
          label: `${s.className} - ${s.sectionName}`,
          subjectName: s.subjectName,
        })),
      });
    }
  }

  return { teacherClashes, roomClashes };
}

export async function getTeacherWeeklyOverviewForSchool(
  schoolId: string,
  role: string,
  academicYearId?: string,
): Promise<{
  academicYearId: string | null;
  academicYearLabel: string | null;
  totalActiveSlots: number;
  sectionsWithTimetableCount: number;
  teacherClashes: TimetableClashItem[];
  roomClashes: TimetableClashItem[];
  teachers: TeacherLoadSummary[];
}> {
  assertTimetablesHubReadRole(role);

  const teacherList = await getTeachersList(schoolId);
  const teacherMetaMap = new Map<string, { name: string; employeeCode: string | null }>();
  for (const t of teacherList) {
    teacherMetaMap.set(t.id, {
      name: t.name || t.email,
      employeeCode: t.employeeCode || null,
    });
  }

  const overview = await withTenant(schoolId, async (tx) => {
    // Resolve active/selected academic year strictly inside tenant
    const year = academicYearId
      ? await tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.id, academicYearId),
            eq(academicYears.schoolId, schoolId),
            isNull(academicYears.deletedAt),
          ),
        })
      : await tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, schoolId),
            eq(academicYears.isActive, true),
            isNull(academicYears.deletedAt),
          ),
        });

    if (!year) {
      return {
        academicYearId: null,
        academicYearLabel: null,
        slots: [] as TimetableSlotForClash[],
      };
    }

    const activeClasses = await tx.query.classes.findMany({
      where: and(
        eq(classes.schoolId, schoolId),
        eq(classes.academicYearId, year.id),
        eq(classes.isActive, true),
        isNull(classes.deletedAt),
      ),
    });
    const classMap = new Map(activeClasses.map((c) => [c.id, c]));

    const activeSections = await tx.query.sections.findMany({
      where: and(
        eq(sections.schoolId, schoolId),
        eq(sections.isActive, true),
        isNull(sections.deletedAt),
      ),
    });
    const sectionMap = new Map(
      activeSections.filter((s) => classMap.has(s.classId)).map((s) => [s.id, s]),
    );

    const activeSubjects = await tx.query.subjects.findMany({
      where: and(
        eq(subjects.schoolId, schoolId),
        eq(subjects.isActive, true),
        isNull(subjects.deletedAt),
      ),
    });
    const subjectMap = new Map(activeSubjects.map((s) => [s.id, s.name]));

    const activeClassSubjects = await tx.query.classSubjects.findMany({
      where: eq(classSubjects.schoolId, schoolId),
    });
    const csToSubjectName = new Map<string, string>();
    for (const cs of activeClassSubjects) {
      csToSubjectName.set(cs.id, subjectMap.get(cs.subjectId) || "Subject");
    }

    const activeRooms = await tx.query.rooms.findMany({
      where: and(eq(rooms.schoolId, schoolId), isNull(rooms.deletedAt)),
    });
    const roomMap = new Map(
      activeRooms.map((r) => [r.id, r.name || r.code || "Room"]),
    );

    const rawSlots = await tx.query.timetablePeriods.findMany({
      where: and(
        eq(timetablePeriods.schoolId, schoolId),
        eq(timetablePeriods.academicYearId, year.id),
        eq(timetablePeriods.isActive, true),
      ),
      orderBy: [asc(timetablePeriods.periodNumber)],
    });

    // Strictly keep slots belonging to active classes in the selected academic year
    const slots: TimetableSlotForClash[] = [];
    for (const p of rawSlots) {
      const sec = sectionMap.get(p.sectionId);
      if (!sec) continue;
      const cls = classMap.get(sec.classId);
      if (!cls) continue;
      const tMeta = p.teacherId ? teacherMetaMap.get(p.teacherId) : null;
      slots.push({
        id: p.id,
        sectionId: p.sectionId,
        classId: cls.id,
        className: cls.displayName,
        sectionName: sec.name,
        subjectName: p.subjectId
          ? subjectMap.get(p.subjectId) || "Subject"
          : "Free",
        teacherId: p.teacherId ?? null,
        teacherName: tMeta?.name ?? null,
        roomId: p.roomId ?? null,
        roomLabel: p.roomId ? roomMap.get(p.roomId) || "Room" : null,
        dayOfWeek: p.dayOfWeek,
        periodNumber: p.periodNumber,
        startTime: p.startTime,
        endTime: p.endTime,
      });
    }

    return {
      academicYearId: year.id,
      academicYearLabel: year.label,
      slots,
    };
  });

  const { teacherClashes, roomClashes } = detectTimetableClashes(overview.slots);
  const sectionsSet = new Set(overview.slots.map((s) => s.sectionId));

  const byTeacher = new Map<string, TeacherLoadSummary>();
  for (const t of teacherList) {
    byTeacher.set(t.id, {
      teacherId: t.id,
      teacherName: t.name || t.email,
      employeeCode: t.employeeCode || null,
      weeklyPeriods: 0,
      byDay: {},
      slots: [],
    });
  }

  for (const s of overview.slots) {
    if (!s.teacherId) continue;
    let entry = byTeacher.get(s.teacherId);
    if (!entry) {
      entry = {
        teacherId: s.teacherId,
        teacherName: s.teacherName || "Teacher",
        employeeCode: null,
        weeklyPeriods: 0,
        byDay: {},
        slots: [],
      };
      byTeacher.set(s.teacherId, entry);
    }
    entry.weeklyPeriods += 1;
    entry.byDay[s.dayOfWeek] = (entry.byDay[s.dayOfWeek] || 0) + 1;
    entry.slots.push(s);
  }

  return {
    academicYearId: overview.academicYearId,
    academicYearLabel: overview.academicYearLabel,
    totalActiveSlots: overview.slots.length,
    sectionsWithTimetableCount: sectionsSet.size,
    teacherClashes,
    roomClashes,
    teachers: Array.from(byTeacher.values()).sort(
      (a, b) => b.weeklyPeriods - a.weeklyPeriods || a.teacherName.localeCompare(b.teacherName),
    ),
  };
}

export async function getTimetablesHubPageDataForActor(actor: {
  schoolId: string;
  role: string;
  userId: string;
}) {
  assertTimetablesHubReadRole(actor.role);
  const schoolId = actor.schoolId;

  const base = await withTenant(schoolId, async (tx) => {
    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { id: true, name: true },
    });
    const activeYear = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, schoolId),
        eq(academicYears.isActive, true),
        isNull(academicYears.deletedAt),
      ),
    });
    const classRows = await tx.query.classes.findMany({
      where: and(
        eq(classes.schoolId, schoolId),
        eq(classes.isActive, true),
        isNull(classes.deletedAt),
      ),
      with: { sections: true },
      orderBy: [asc(classes.sortOrder)],
    });
    const subjectRows = await tx.query.subjects.findMany({
      where: and(
        eq(subjects.schoolId, schoolId),
        eq(subjects.isActive, true),
        isNull(subjects.deletedAt),
      ),
      orderBy: [asc(subjects.name)],
    });
    const roomRows = await tx.query.rooms.findMany({
      where: and(eq(rooms.schoolId, schoolId), isNull(rooms.deletedAt)),
      orderBy: [asc(rooms.name)],
    });
    const bellRows = await tx.query.bellSchedule.findMany({
      where: and(
        eq(bellSchedule.schoolId, schoolId),
        eq(bellSchedule.isActive, true),
      ),
    });
    const pendingSubs = await tx.query.timetableSubstitutions.findMany({
      where: and(
        eq(timetableSubstitutions.schoolId, schoolId),
        eq(timetableSubstitutions.status, "PENDING"),
      ),
      columns: { id: true },
    });

    return {
      schoolName: school?.name || "School",
      activeYearLabel: activeYear?.label || null,
      activeYearId: activeYear?.id || null,
      classrooms: classRows.map((c) => ({
        id: c.id,
        displayName: c.displayName,
        sections: (c.sections || [])
          .filter((s: any) => s.isActive !== false && !s.deletedAt)
          .map((s: any) => ({ id: s.id, name: s.name })),
      })),
      subjects: subjectRows.map((s) => ({
        id: s.id,
        name: s.name,
        code: s.code,
      })),
      rooms: roomRows.map((r) => ({
        id: r.id,
        name: r.name,
        code: r.code,
        roomType: r.roomType,
        capacity: r.capacity,
      })),
      bellPeriodsCount: bellRows.length,
      pendingSubstitutionsCount: pendingSubs.length,
    };
  });

  const teachers = await getTeachersList(schoolId);
  const teacherOverview = await getTeacherWeeklyOverviewForSchool(
    schoolId,
    actor.role,
    base.activeYearId || undefined,
  );
  const hubActor = {
    userId: actor.userId,
    schoolId,
    email: "system@schoolmitra.internal",
    role: actor.role,
  };
  const bellScheduleData = await getBellSchedulePageData(schoolId);
  const substitutionsData = await getSubstitutionsWorkbenchPageData(hubActor);
  const generatorData = await getTimetableGeneratorPageData(schoolId);

  return {
    canWrite: TIMETABLES_HUB_WRITE_ROLES.has(actor.role),
    schoolName: base.schoolName,
    activeYearLabel: base.activeYearLabel,
    activeYearId: base.activeYearId,
    classrooms: base.classrooms,
    subjects: base.subjects,
    rooms: base.rooms,
    teachers: teachers.map((t) => ({
      id: t.id,
      email: t.email,
      name: t.name,
    })),
    bellPeriodsCount: base.bellPeriodsCount,
    pendingSubstitutionsCount: base.pendingSubstitutionsCount,
    teacherOverview,
    bellScheduleData,
    substitutionsData,
    generatorData,
  };
}
