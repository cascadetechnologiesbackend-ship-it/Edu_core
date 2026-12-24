import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  mockClassSubjectsUpdate,
  mockSectionSubjectTeachersInsert,
  mockInvalidateTeachingStaffCache,
  mockClearTeacherScopeCache,
} = vi.hoisted(() => ({
  mockClassSubjectsUpdate: vi.fn(),
  mockSectionSubjectTeachersInsert: vi.fn(),
  mockInvalidateTeachingStaffCache: vi.fn(),
  mockClearTeacherScopeCache: vi.fn(),
}));

vi.mock("@/lib/hr/teachingStaffService", () => ({
  invalidateTeachingStaffCache: mockInvalidateTeachingStaffCache,
  getCanonicalTeachingStaff: vi.fn(),
}));

vi.mock("@/lib/teacherEventEngine/scopeResolver", () => ({
  clearTeacherScopeCache: mockClearTeacherScopeCache,
}));

vi.mock("@/lib/requestContext", () => ({
  getClientRequestContext: vi.fn(() => ({
    ipAddress: "127.0.0.1",
    userAgent: "vitest",
  })),
}));

const mockClassSubjectRecord = {
  id: "cs-101",
  schoolId: "school-1",
  classId: "class-1",
  subjectId: "subj-1",
  assignedTeacherId: "teacher-old-1",
  periodsPerWeek: 5,
  isElective: false,
};

const mockActiveYear = {
  id: "ay-2026",
  schoolId: "school-1",
  isActive: true,
};

const mockSections = [
  { id: "sec-A", name: "A", classId: "class-1", schoolId: "school-1", isActive: true },
  { id: "sec-B", name: "B", classId: "class-1", schoolId: "school-1", isActive: true },
];

vi.mock("@schoolmitra/database", () => {
  const mockDb = {
    query: {
      classSubjects: {
        findFirst: vi.fn(async () => ({ ...mockClassSubjectRecord })),
      },
      academicYears: {
        findFirst: vi.fn(async () => ({ ...mockActiveYear })),
      },
      sections: {
        findMany: vi.fn(async () => [...mockSections]),
      },
      sectionSubjectTeachers: {
        findFirst: vi.fn(async () => null),
        findMany: vi.fn(async () => []),
      },
    },
    update: () => ({
      set: (values: any) => ({
        where: () => {
          mockClassSubjectsUpdate(values);
          return Promise.resolve({ rowCount: 1 });
        },
      }),
    }),
    insert: () => ({
      values: (values: any) => {
        mockSectionSubjectTeachersInsert(values);
        return {
          returning: () => [{ id: "sst-new-id", ...values }],
          then: (resolve: any) => Promise.resolve([{ id: "sst-new-id", ...values }]).then(resolve),
        };
      },
    }),
  };

  return {
    db: mockDb,
    withTenant: vi.fn(async (_schoolId: string, callback: (tx: any) => Promise<any>) => {
      return callback(mockDb);
    }),
  };
});

import { setClassSubjectLead } from "@/lib/hr/teacherAllocationCore";

describe("S18 L2: Consolidated setClassSubjectLead Domain Function", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1. Updates classSubjects.assignedTeacherId and auto-seeds active sections", async () => {
    const res = await setClassSubjectLead({
      schoolId: "school-1",
      classSubjectId: "cs-101",
      teacherId: "teacher-new-2",
      periodsPerWeek: 6,
    });

    expect(res.success).toBe(true);
    expect(res.oldTeacherId).toBe("teacher-old-1");
    expect(res.newTeacherId).toBe("teacher-new-2");
    expect(res.classId).toBe("class-1");

    expect(mockClassSubjectsUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        assignedTeacherId: "teacher-new-2",
        periodsPerWeek: 6,
      }),
    );

    expect(mockSectionSubjectTeachersInsert).toHaveBeenCalledTimes(2);
    expect(mockSectionSubjectTeachersInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        schoolId: "school-1",
        academicYearId: "ay-2026",
        classSubjectId: "cs-101",
        teacherId: "teacher-new-2",
        isPrimary: true,
        periodsPerWeek: 6,
        isActive: true,
        effectiveTo: null,
      }),
    );
  });

  it("2. Clears scope cache for BOTH old and new teachers (displacement-aware)", async () => {
    await setClassSubjectLead({
      schoolId: "school-1",
      classSubjectId: "cs-101",
      teacherId: "teacher-new-2",
    });

    expect(mockInvalidateTeachingStaffCache).toHaveBeenCalledWith("school-1");
    expect(mockClearTeacherScopeCache).toHaveBeenCalledWith("teacher-old-1");
    expect(mockClearTeacherScopeCache).toHaveBeenCalledWith("teacher-new-2");
    expect(mockClearTeacherScopeCache).toHaveBeenCalledWith();
  });

  it("3. Unassigning teacher (teacherId = null) clears lead without seeding sections", async () => {
    const res = await setClassSubjectLead({
      schoolId: "school-1",
      classSubjectId: "cs-101",
      teacherId: null,
    });

    expect(res.success).toBe(true);
    expect(res.newTeacherId).toBeNull();
    expect(mockClassSubjectsUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        assignedTeacherId: null,
      }),
    );
    expect(mockSectionSubjectTeachersInsert).not.toHaveBeenCalled();
    expect(mockClearTeacherScopeCache).toHaveBeenCalledWith("teacher-old-1");
  });
});
