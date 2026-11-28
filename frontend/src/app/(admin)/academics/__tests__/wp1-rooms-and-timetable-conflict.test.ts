import { describe, it, expect, vi, beforeEach } from "vitest";
import { getTableName } from "drizzle-orm";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    cache: <T extends (...args: any[]) => any>(fn: T): T => fn,
  };
});

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: vi.fn(() => new Map()),
}));

vi.mock("@/lib/requestContext", () => ({
  getClientRequestContext: vi.fn(() => ({
    ipAddress: "127.0.0.1",
    userAgent: "WP1-Conflict-Test",
  })),
}));

vi.mock("@/lib/auditLogger", () => ({
  logAuditEvent: vi.fn(async () => {}),
}));

vi.mock("@/app/(admin)/hr/teachingStaff", () => ({
  getActiveApprovedLeaveStaffMap: vi.fn(async () => new Map()),
  getTeachingStaffAvailability: vi.fn(async () => []),
  getCanonicalTeachingStaff: vi.fn(async () => []),
}));

vi.mock("@/lib/teacherEventEngine/scopeResolver", () => ({
  clearTeacherScopeCache: vi.fn(),
}));

const { activeSessionRef, mockStore, writeSpy } = vi.hoisted(() => {
  const activeSessionRef = {
    current: {
      userId: "admin-1",
      role: "SCHOOL_ADMIN",
      schoolId: "school-alpha",
      email: "admin@alpha.edu",
    },
  };

  const mockStore = {
    academicYears: [
      { id: "ay-alpha", schoolId: "school-alpha", label: "2026-27", isActive: true },
    ],
    classes: [
      { id: "cls-6", schoolId: "school-alpha", displayName: "Class 6", isActive: true },
    ],
    sections: [
      { id: "sec-6a", classId: "cls-6", schoolId: "school-alpha", name: "A", capacity: 40, roomId: null as string | null, roomNumber: null as string | null, isActive: true },
      { id: "sec-6b", classId: "cls-6", schoolId: "school-alpha", name: "B", capacity: 40, roomId: null as string | null, roomNumber: null as string | null, isActive: true },
    ],
    rooms: [
      {
        id: "room-r12",
        schoolId: "school-alpha",
        code: "R-12",
        name: "Room 12",
        capacity: 40,
        roomType: "CLASSROOM",
        isExamUsable: true,
        isActive: true,
        deletedAt: null as Date | null,
      },
      {
        id: "room-other-school",
        schoolId: "school-beta",
        code: "B-101",
        name: "Beta Room",
        capacity: 30,
        roomType: "CLASSROOM",
        isExamUsable: true,
        isActive: true,
        deletedAt: null as Date | null,
      },
    ],
    classSubjects: [
      {
        id: "cs-math",
        schoolId: "school-alpha",
        classId: "cls-6",
        subjectId: "subj-math",
        assignedTeacherId: "teacher-1",
      },
      {
        id: "cs-sci",
        schoolId: "school-alpha",
        classId: "cls-6",
        subjectId: "subj-sci",
        assignedTeacherId: "teacher-2",
      },
    ],
    sectionSubjectTeachers: [] as any[],
    timetablePeriods: [] as any[],
  };

  const writeSpy = {
    timetableInserts: [] as any[],
    timetableUpdates: [] as any[],
  };

  return { activeSessionRef, mockStore, writeSpy };
});

function extractStrings(cond: any): string[] {
  const results: string[] = [];
  function walk(node: any, depth = 0) {
    if (!node || depth > 12) return;
    if (typeof node === "string") {
      results.push(node);
      return;
    }
    if (typeof node.value === "string") results.push(node.value);
    if (Array.isArray(node.queryChunks)) {
      for (const c of node.queryChunks) walk(c, depth + 1);
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
    }
  }
  try {
    walk(cond);
  } catch {}
  return results;
}

vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () =>
    activeSessionRef.current ? { user: activeSessionRef.current } : null,
  ),
}));

vi.mock("@/lib/serverAuth", () => ({
  requireAuth: vi.fn(async (allowedRoles?: readonly string[]) => {
    const s = activeSessionRef.current;
    if (!s) throw new Error("Unauthorized");
    if (allowedRoles && !allowedRoles.includes(s.role)) {
      throw new Error(`Forbidden: ${s.role}`);
    }
    return {
      session: { user: s },
      userId: s.userId,
      role: s.role,
      schoolId: s.schoolId,
      email: s.email,
    };
  }),
  requireSchool: vi.fn(async () => ({
    id: activeSessionRef.current.schoolId,
    name: "Alpha School",
  })),
}));

vi.mock("@/db", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const createExecutor = (tenantSchoolId: string) => ({
    query: {
      academicYears: {
        findFirst: vi.fn(async () =>
          mockStore.academicYears.find((y) => y.schoolId === tenantSchoolId && y.isActive) || null,
        ),
      },
      classes: {
        findFirst: vi.fn(async ({ where }: any) => {
          const strs = extractStrings(where);
          return (
            mockStore.classes.find(
              (c) => c.schoolId === tenantSchoolId && c.isActive && strs.includes(c.id),
            ) || null
          );
        }),
      },
      sections: {
        findFirst: vi.fn(async ({ where }: any) => {
          const strs = extractStrings(where);
          return (
            mockStore.sections.find(
              (s) => s.schoolId === tenantSchoolId && s.isActive && strs.includes(s.id),
            ) || null
          );
        }),
      },
      rooms: {
        findFirst: vi.fn(async ({ where }: any) => {
          const strs = extractStrings(where);
          return (
            mockStore.rooms.find(
              (r) =>
                r.schoolId === tenantSchoolId &&
                r.isActive &&
                !r.deletedAt &&
                (strs.includes(r.id) || strs.includes(r.code)),
            ) || null
          );
        }),
      },
      classSubjects: {
        findFirst: vi.fn(async ({ where }: any) => {
          const strs = extractStrings(where);
          return (
            mockStore.classSubjects.find(
              (cs) =>
                cs.schoolId === tenantSchoolId &&
                (strs.includes(cs.id) || strs.includes(cs.subjectId)),
            ) || null
          );
        }),
      },
      sectionSubjectTeachers: {
        findMany: vi.fn(async () => mockStore.sectionSubjectTeachers),
      },
      timetablePeriods: {
        findMany: vi.fn(async () =>
          mockStore.timetablePeriods.filter(
            (p) => p.schoolId === tenantSchoolId && p.isActive !== false,
          ),
        ),
        findFirst: vi.fn(async ({ where }: any) => {
          const strs = extractStrings(where);
          return (
            mockStore.timetablePeriods.find(
              (p) =>
                p.schoolId === tenantSchoolId &&
                p.isActive !== false &&
                strs.includes(p.id),
            ) || null
          );
        }),
      },
    },
    insert: (table: any) => ({
      values: (val: any) => {
        const tblName = getTableName(table);
        const inserted = { id: `${tblName}-${Date.now()}-${Math.random()}`, ...val, isActive: true };
        if (tblName === "timetable_periods") {
          mockStore.timetablePeriods.push(inserted);
          writeSpy.timetableInserts.push(inserted);
        }
        return {
          returning: async () => [inserted],
          then: (resolve: any) => Promise.resolve([inserted]).then(resolve),
        };
      },
    }),
    update: (table: any) => ({
      set: (updates: any) => ({
        where: vi.fn(async (whereClause: any) => {
          const tblName = getTableName(table);
          if (tblName === "timetable_periods") {
            writeSpy.timetableUpdates.push({ updates, strs: extractStrings(whereClause) });
          }
          return { rowCount: 1 };
        }),
      }),
    }),
  });

  const baseExec = createExecutor("school-alpha");
  return {
    ...actual,
    db: baseExec,
    withTenant: vi.fn(async (schoolId: string, fn: any) => fn(createExecutor(schoolId))),
  };
});

import {
  saveTimetablePeriod,
  copyMondayToAllDays,
  copyTimetableToSection,
} from "../actions/timetable.actions";
import { saveSection } from "../actions";

describe("WP1 Unit Rules: Room Conflicts, Canonicalization, Atomic Copy & BL3 Section Linkage", () => {
  beforeEach(() => {
    activeSessionRef.current = {
      userId: "admin-1",
      role: "SCHOOL_ADMIN",
      schoolId: "school-alpha",
      email: "admin@alpha.edu",
    };
    mockStore.timetablePeriods.length = 0;
    writeSpy.timetableInserts.length = 0;
    writeSpy.timetableUpdates.length = 0;
  });

  it("1. saveTimetablePeriod rejects overlapping time in same roomId with ROOM_CONFLICT, allows self-update and non-overlapping times", async () => {
    const first = await saveTimetablePeriod({
      sectionId: "sec-6a",
      dayOfWeek: "MONDAY",
      periodNumber: 1,
      startTime: "08:00",
      endTime: "08:45",
      periodType: "REGULAR",
      subjectId: "subj-math",
      teacherId: "teacher-1",
      roomId: "room-r12",
    });
    expect(first).toEqual({ success: true });

    // Overlapping slot in sec-6b for the SAME roomId with different teacher
    const clash = await saveTimetablePeriod({
      sectionId: "sec-6b",
      dayOfWeek: "MONDAY",
      periodNumber: 1,
      startTime: "08:15",
      endTime: "09:00",
      periodType: "REGULAR",
      subjectId: "subj-sci",
      teacherId: "teacher-2",
      roomId: "room-r12",
    });
    expect(clash.success).toBe(false);
    if (!clash.success) {
      expect(clash.errorType).toBe("ROOM_CONFLICT");
      expect(clash.conflictingDay).toBe("MONDAY");
      expect(clash.conflictingPeriodNumber).toBe(1);
    }

    // Canonicalized legacy string ("  r-12 ") still collides with uppercase master room "R-12"
    const legacyLowercaseClash = await saveTimetablePeriod({
      sectionId: "sec-6b",
      dayOfWeek: "MONDAY",
      periodNumber: 1,
      startTime: "08:15",
      endTime: "09:00",
      periodType: "REGULAR",
      subjectId: "subj-sci",
      teacherId: "teacher-2",
      roomId: null,
      roomNumber: "  r-12 ",
    });
    expect(legacyLowercaseClash.success).toBe(false);
    if (!legacyLowercaseClash.success) {
      expect(legacyLowercaseClash.errorType).toBe("ROOM_CONFLICT");
    }

    // Non-overlapping period in sec-6b succeeds
    const laterSlot = await saveTimetablePeriod({
      sectionId: "sec-6b",
      dayOfWeek: "MONDAY",
      periodNumber: 2,
      startTime: "08:45",
      endTime: "09:30",
      periodType: "REGULAR",
      subjectId: "subj-sci",
      teacherId: "teacher-2",
      roomId: "room-r12",
    });
    expect(laterSlot).toEqual({ success: true });

    // Self-update on same slot excludes self cleanly
    const existingP1 = mockStore.timetablePeriods.find(
      (p) => p.sectionId === "sec-6a" && p.periodNumber === 1,
    );
    const selfUpdate = await saveTimetablePeriod({
      id: existingP1!.id,
      sectionId: "sec-6a",
      dayOfWeek: "MONDAY",
      periodNumber: 1,
      startTime: "08:00",
      endTime: "08:45",
      periodType: "REGULAR",
      subjectId: "subj-math",
      teacherId: "teacher-1",
      roomId: "room-r12",
    });
    expect(selfUpdate).toEqual({ success: true });
  });

  it("2. Atomic multi-day copy: copyMondayToAllDays fails entire copy with per-slot conflict list and writes ZERO rows if Tuesday collides", async () => {
    // Sec-6A Monday P1 & P2 in R-12
    mockStore.timetablePeriods.push(
      {
        id: "mon-p1",
        schoolId: "school-alpha",
        academicYearId: "ay-alpha",
        sectionId: "sec-6a",
        dayOfWeek: "MONDAY",
        periodNumber: 1,
        startTime: "08:00",
        endTime: "08:45",
        periodType: "REGULAR",
        subjectId: "subj-math",
        teacherId: "teacher-1",
        roomId: "room-r12",
        roomNumber: "R-12",
        isActive: true,
      },
      {
        id: "mon-p2",
        schoolId: "school-alpha",
        academicYearId: "ay-alpha",
        sectionId: "sec-6a",
        dayOfWeek: "MONDAY",
        periodNumber: 2,
        startTime: "08:45",
        endTime: "09:30",
        periodType: "REGULAR",
        subjectId: "subj-math",
        teacherId: "teacher-1",
        roomId: "room-r12",
        roomNumber: "R-12",
        isActive: true,
      },
      // Existing conflict in Sec-6B on TUESDAY overlapping P2 in lowercase legacy "r-12"
      {
        id: "tue-conflict",
        schoolId: "school-alpha",
        academicYearId: "ay-alpha",
        sectionId: "sec-6b",
        dayOfWeek: "TUESDAY",
        periodNumber: 2,
        startTime: "08:45",
        endTime: "09:30",
        periodType: "REGULAR",
        subjectId: "subj-sci",
        teacherId: "teacher-2",
        roomId: null,
        roomNumber: "r-12",
        isActive: true,
      },
    );

    const res = await copyMondayToAllDays("sec-6a");
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.errorType).toBe("TIMETABLE_CONFLICT");
      expect(res.copiedCount).toBe(0);
      expect(res.conflicts.length).toBeGreaterThanOrEqual(1);
      expect(
        res.conflicts.some(
          (c) =>
            c.dayOfWeek === "TUESDAY" &&
            c.periodNumber === 2 &&
            c.conflictType === "ROOM_CONFLICT",
        ),
      ).toBe(true);
    }

    // Critical invariant: ZERO rows inserted or updated across Tue-Sat
    expect(writeSpy.timetableInserts.length).toBe(0);
    expect(writeSpy.timetableUpdates.length).toBe(0);
    expect(mockStore.timetablePeriods.length).toBe(3);
  });

  it("3. Atomic section copy: copyTimetableToSection rejects conflicts atomically with zero writes", async () => {
    mockStore.timetablePeriods.push(
      {
        id: "src-mon-1",
        schoolId: "school-alpha",
        academicYearId: "ay-alpha",
        sectionId: "sec-6a",
        dayOfWeek: "WEDNESDAY",
        periodNumber: 1,
        startTime: "08:00",
        endTime: "08:45",
        periodType: "REGULAR",
        subjectId: "subj-math",
        teacherId: "teacher-1",
        roomId: "room-r12",
        roomNumber: "R-12",
        isActive: true,
      },
      // Existing 3rd section holding teacher-1 on WEDNESDAY P1
      {
        id: "other-wed-1",
        schoolId: "school-alpha",
        academicYearId: "ay-alpha",
        sectionId: "sec-6c",
        dayOfWeek: "WEDNESDAY",
        periodNumber: 1,
        startTime: "08:00",
        endTime: "08:45",
        periodType: "REGULAR",
        subjectId: "subj-math",
        teacherId: "teacher-1",
        roomId: null,
        roomNumber: null,
        isActive: true,
      },
    );

    const res = await copyTimetableToSection("sec-6a", "sec-6b");
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.errorType).toBe("TIMETABLE_CONFLICT");
      expect(res.copiedCount).toBe(0);
      expect(
        res.conflicts.some(
          (c) => c.dayOfWeek === "WEDNESDAY" && c.conflictType === "TEACHER_CONFLICT",
        ),
      ).toBe(true);
    }

    expect(writeSpy.timetableInserts.length).toBe(0);
    expect(writeSpy.timetableUpdates.length).toBe(0);
  });

  it("4. BL3: saveSection rejects cross-school roomId and persists same-school roomId + code", async () => {
    await expect(
      saveSection({
        id: "sec-6a",
        classId: "cls-6",
        name: "A",
        capacity: 40,
        roomId: "room-other-school",
      }),
    ).rejects.toThrow("INVALID_ROOM");

    const ok = await saveSection({
      id: "sec-6a",
      classId: "cls-6",
      name: "A",
      capacity: 40,
      roomId: "room-r12",
    });
    expect(ok).toEqual({ success: true });
  });
});
