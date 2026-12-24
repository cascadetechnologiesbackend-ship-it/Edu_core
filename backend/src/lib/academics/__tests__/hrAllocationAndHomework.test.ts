import { describe, it, expect, vi, beforeEach } from "vitest";

const { store, spies } = vi.hoisted(() => {
  const store = {
    sections: [
      {
        id: "11111111-1111-4111-8111-111111111101",
        schoolId: "school-1",
        classId: "22222222-2222-4222-8222-222222222201",
        name: "A",
        capacity: 40,
        classTeacherId: null as string | null,
        roomId: null as string | null,
        roomNumber: "101",
        isActive: true,
        class: {
          id: "22222222-2222-4222-8222-222222222201",
          schoolId: "school-1",
          displayName: "Class 1",
          academicYearId: "ay-1",
        },
      },
    ],
    classTeacherAssignments: [] as Array<{
      id: string;
      schoolId: string;
      academicYearId: string;
      sectionId: string;
      teacherId: string;
      role: "PRIMARY" | "DEPUTY";
      isActive: boolean;
      effectiveFrom: string;
      effectiveTo: string | null;
      notes: string | null;
    }>,
    timetablePeriods: [] as Array<{
      id: string;
      schoolId: string;
      sectionId: string;
      teacherId: string;
      isActive: boolean;
    }>,
    auditLogs: [] as any[],
    domainEvents: [] as any[],
  };

  const spies = {
    saveSection: vi.fn(async () => ({ success: true })),
    saveClassSubject: vi.fn(async () => ({ success: true })),
    setClassSubjectLead: vi.fn(async () => ({ success: true })),
    clearTeacherScopeCache: vi.fn(),
    invalidateTeachingStaffCache: vi.fn(async () => {}),
  };

  return { store, spies };
});

vi.mock("@schoolmitra/database", () => {
  const tx = {
    select: vi.fn(() => ({
      from: () => ({
        where: () => ({
          for: async () => [],
        }),
      }),
    })),
    query: {
      academicYears: {
        findFirst: vi.fn(async () => ({ id: "ay-1", schoolId: "school-1", isActive: true })),
      },
      schools: {
        findFirst: vi.fn(async () => ({ id: "school-1", featureFlags: {} })),
      },
      sections: {
        findFirst: vi.fn(async () => store.sections[0] || null),
      },
      classTeacherAssignments: {
        findFirst: vi.fn(async ({ where }: any) => {
          return store.classTeacherAssignments.find((a) => a.isActive) || null;
        }),
      },
      timetablePeriods: {
        findFirst: vi.fn(async () => store.timetablePeriods.find((p) => p.isActive) || null),
      },
    },
    insert: vi.fn((table: any) => ({
      values: (row: any) => {
        const tableName = table?.__name || "";
        if (row && "tableName" in row && "purposeId" in row) {
          store.auditLogs.push(row);
          return Promise.resolve([row]);
        }
        if (row && "eventType" in row && "aggregateId" in row) {
          store.domainEvents.push(row);
          return Promise.resolve([row]);
        }
        if (row && "sectionId" in row && "teacherId" in row && "role" in row) {
          const created = {
            id: `cta-${store.classTeacherAssignments.length + 1}`,
            ...row,
          };
          store.classTeacherAssignments.push(created);
          return {
            returning: async () => [{ id: created.id }],
          };
        }
        return {
          returning: async () => [{ id: `row-${tableName}` }],
        };
      },
    })),
    update: vi.fn(() => ({
      set: (patch: any) => ({
        where: async () => {
          if ("classTeacherId" in patch && store.sections[0]) {
            store.sections[0].classTeacherId = patch.classTeacherId;
          }
          if ("isActive" in patch && patch.isActive === false) {
            for (const a of store.classTeacherAssignments) {
              if (a.isActive) {
                a.isActive = false;
                a.effectiveTo = patch.effectiveTo ?? null;
              }
            }
          }
          return [];
        },
      }),
    })),
  };

  return {
    db: tx,
    withTenant: vi.fn(async (_schoolId: string, fn: any) => fn(tx)),
  };
});

vi.mock("@schoolmitra/database/tenant", () => ({
  withTenant: vi.fn(async (_schoolId: string, fn: any) => fn({})),
  withPlatformContext: vi.fn(async (fn: any) => fn({})),
}));

vi.mock("@/lib/teacherEventEngine/scopeResolver", () => ({
  clearTeacherScopeCache: spies.clearTeacherScopeCache,
}));

vi.mock("@/lib/hr/teachingStaffService", () => ({
  invalidateTeachingStaffCache: spies.invalidateTeachingStaffCache,
}));

vi.mock("@/lib/academics/academicsCoreService", () => ({
  getAcademicsHubPageData: vi.fn(),
  getMappingPageData: vi.fn(),
  getSubjectsCatalogPageData: vi.fn(),
  getEligibleTeachers: vi.fn(),
  getClassrooms: vi.fn(),
  getTeachersList: vi.fn(),
  saveClassroom: vi.fn(),
  saveSection: spies.saveSection,
  getSubjects: vi.fn(),
  saveSubject: vi.fn(),
  getClassSubjects: vi.fn(),
  saveClassSubject: spies.saveClassSubject,
  batchUpdateClassSubjectMappings: vi.fn(),
  getAssignments: vi.fn(),
  saveAssignment: vi.fn(),
  getAssignmentSubmissions: vi.fn(),
  gradeSubmission: vi.fn(),
  submitAssignment: vi.fn(),
  getLessonPlans: vi.fn(),
  saveLessonPlan: vi.fn(),
}));

import {
  upsertClassTeacherAssignmentCore,
} from "@/lib/hr/teacherAllocationCore";
import { academicsRouter } from "@/server/routers/academics";

describe("HR Allocation Parity & Atomicity", () => {
  beforeEach(() => {
    store.sections[0]!.classTeacherId = null;
    store.classTeacherAssignments = [];
    store.timetablePeriods = [];
    store.auditLogs = [];
    store.domainEvents = [];
    vi.clearAllMocks();
  });

  it("returns unchanged: true without duplicate audit logs when re-assigning the same active teacher", async () => {
    const today = new Date().toISOString().split("T")[0]!;
    store.sections[0]!.classTeacherId = "33333333-3333-4333-8333-333333333301";
    store.classTeacherAssignments.push({
      id: "cta-existing",
      schoolId: "school-1",
      academicYearId: "ay-1",
      sectionId: store.sections[0]!.id,
      teacherId: "33333333-3333-4333-8333-333333333301",
      role: "PRIMARY",
      isActive: true,
      effectiveFrom: today,
      effectiveTo: null,
      notes: null,
    });

    const res = await upsertClassTeacherAssignmentCore(
      {
        userId: "hr-1",
        schoolId: "school-1",
        role: "HR_MANAGER",
        email: "hr@school.edu",
      },
      {
        sectionId: store.sections[0]!.id,
        teacherId: "33333333-3333-4333-8333-333333333301",
        role: "PRIMARY",
      },
    );

    expect(res.success).toBe(true);
    expect(res.unchanged).toBe(true);
    expect(store.auditLogs).toHaveLength(0);
    expect(store.domainEvents).toHaveLength(0);
  });

  it("sets timetableNotice: true when outgoing teacher still has published timetable periods", async () => {
    const today = new Date().toISOString().split("T")[0]!;
    const oldTeacher = "33333333-3333-4333-8333-333333333301";
    const newTeacher = "33333333-3333-4333-8333-333333333302";

    store.sections[0]!.classTeacherId = oldTeacher;
    store.classTeacherAssignments.push({
      id: "cta-old",
      schoolId: "school-1",
      academicYearId: "ay-1",
      sectionId: store.sections[0]!.id,
      teacherId: oldTeacher,
      role: "PRIMARY",
      isActive: true,
      effectiveFrom: today,
      effectiveTo: null,
      notes: null,
    });
    store.timetablePeriods.push({
      id: "tt-1",
      schoolId: "school-1",
      sectionId: store.sections[0]!.id,
      teacherId: oldTeacher,
      isActive: true,
    });

    const res = await upsertClassTeacherAssignmentCore(
      {
        userId: "hr-1",
        schoolId: "school-1",
        role: "HR_MANAGER",
        email: "hr@school.edu",
      },
      {
        sectionId: store.sections[0]!.id,
        teacherId: newTeacher,
        role: "PRIMARY",
      },
    );

    expect(res.success).toBe(true);
    expect(res.timetableNotice).toBe(true);
    expect(store.auditLogs).toHaveLength(1);
    expect(store.domainEvents).toHaveLength(1);
  });

  it("blocks HR_MANAGER from creating a new section or mutating structural fields", async () => {
    const caller = academicsRouter.createCaller({
      db: {} as any,
      session: {
        user: {
          id: "hr-1",
          schoolId: "school-1",
          role: "HR_MANAGER",
          email: "hr@school.edu",
        },
      } as any,
      req: { headers: new Headers() },
      ip: "127.0.0.1",
      userAgent: "vitest",
    });

    await expect(
      caller.saveSection({
        classId: store.sections[0]!.classId,
        name: "B",
        capacity: 40,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      caller.saveSection({
        id: store.sections[0]!.id,
        classId: store.sections[0]!.classId,
        name: "A-Renamed",
        capacity: 40,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      caller.saveClassSubject({
        classId: store.sections[0]!.classId,
        subjectId: "44444444-4444-4444-8444-444444444401",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(spies.saveSection).not.toHaveBeenCalled();
    expect(spies.saveClassSubject).not.toHaveBeenCalled();
  });

  it("allows HR_MANAGER to update classTeacherId on an existing section via saveSection", async () => {
    const caller = academicsRouter.createCaller({
      db: {} as any,
      session: {
        user: {
          id: "hr-1",
          schoolId: "school-1",
          role: "HR_MANAGER",
          email: "hr@school.edu",
        },
      } as any,
      req: { headers: new Headers() },
      ip: "127.0.0.1",
      userAgent: "vitest",
    });

    const res = await caller.saveSection({
      id: store.sections[0]!.id,
      classId: store.sections[0]!.classId,
      name: "A",
      capacity: 40,
      roomNumber: "101",
      classTeacherId: "33333333-3333-4333-8333-333333333302",
    });

    expect(res.success).toBe(true);
    expect(store.sections[0]!.classTeacherId).toBe(
      "33333333-3333-4333-8333-333333333302",
    );
  });
});
