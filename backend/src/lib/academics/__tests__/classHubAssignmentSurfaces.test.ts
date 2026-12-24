import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  activeSessionRef,
  mockTwoSchoolStore,
  withTenantExecutions,
  clearTeacherScopeCacheMock,
  mockClassesFindFirst,
  mockSectionsFindFirst,
  mockClassSubjectsFindFirst,
  mockSectionSubjectTeachersFindFirst,
  mockSubjectsFindFirst,
  mockTx,
} = vi.hoisted(() => {
  const activeSessionRef: {
    current: {
      userId: string;
      role: string;
      schoolId: string;
      email: string;
    } | null;
  } = {
    current: {
      userId: "admin-A1",
      role: "SCHOOL_ADMIN",
      schoolId: "school-A",
      email: "admin@school-a.edu",
    },
  };

  const mockTwoSchoolStore = {
    classes: [
      { id: "class-A1", schoolId: "school-A", displayName: "Class 1", isActive: true },
      { id: "class-B1", schoolId: "school-B", displayName: "Class 10", isActive: true },
    ],
    sections: [
      { id: "sec-A1", schoolId: "school-A", classId: "class-A1", name: "A", classTeacherId: null, roomNumber: "101", isActive: true },
      { id: "sec-B1", schoolId: "school-B", classId: "class-B1", name: "B", classTeacherId: null, roomNumber: "201", isActive: true },
    ],
    classSubjects: [
      { id: "cs-A1", schoolId: "school-A", classId: "class-A1", subjectId: "sub-A1", assignedTeacherId: null },
      { id: "cs-B1", schoolId: "school-B", classId: "class-B1", subjectId: "sub-B1", assignedTeacherId: null },
    ],
    subjects: [
      { id: "sub-A1", schoolId: "school-A", name: "Mathematics", code: "MATH1", isActive: true },
      { id: "sub-B1", schoolId: "school-B", name: "English", code: "ENG1", isActive: true },
    ],
    teachersBySchool: {
      "school-A": [
        {
          id: "user-A1",
          staffId: "staff-A1",
          schoolId: "school-A",
          name: "Priya Sharma",
          email: "priya.sharma@school-a.edu",
          employeeCode: "NH-T01",
          designationName: "PRT Primary Teacher",
          departmentName: "Primary Wing",
          isTeaching: true,
        },
        {
          id: "user-A2",
          staffId: "staff-A2",
          schoolId: "school-A",
          name: "Rajesh Kumar",
          email: "rajesh.kumar@school-a.edu",
          employeeCode: "NH-T02",
          designationName: "TGT Mathematics",
          departmentName: "Secondary Wing",
          isTeaching: true,
        },
      ],
      "school-B": [
        {
          id: "user-B1",
          staffId: "staff-B1",
          schoolId: "school-B",
          name: "Kavita Rao",
          email: "kavita.rao@school-b.edu",
          employeeCode: "DPS-T01",
          designationName: "PGT English",
          departmentName: "Senior Wing",
          isTeaching: true,
        },
      ],
    } as Record<string, any[]>,
  };

  const withTenantExecutions: Array<{ schoolId: string }> = [];
  const clearTeacherScopeCacheMock = vi.fn();

  const createChainable = () => {
    const chain: any = {
      values: vi.fn(() => chain),
      set: vi.fn(() => chain),
      where: vi.fn(() => chain),
      returning: vi.fn(() => Promise.resolve([{ id: "mock-id" }])),
      then: (resolve: any) => Promise.resolve([{ id: "mock-id" }]).then(resolve),
    };
    return chain;
  };

  const mockClassesFindFirst = vi.fn();
  const mockSectionsFindFirst = vi.fn();
  const mockClassSubjectsFindFirst = vi.fn();
  const mockSectionSubjectTeachersFindFirst = vi.fn();
  const mockSubjectsFindFirst = vi.fn();

  const mockTx = {
    query: {
      classes: { findFirst: mockClassesFindFirst },
      sections: {
        findFirst: mockSectionsFindFirst,
        findMany: vi.fn(async () =>
          mockTwoSchoolStore.sections.filter(
            (s) => s.schoolId === activeSessionRef.current?.schoolId,
          ),
        ),
      },
      classSubjects: { findFirst: mockClassSubjectsFindFirst },
      subjects: { findFirst: mockSubjectsFindFirst },
      sectionSubjectTeachers: {
        findFirst: mockSectionSubjectTeachersFindFirst,
        findMany: vi.fn(async () => [
          {
            id: "sst-1",
            classSubjectId: "cs-A1",
            sectionId: "sec-A1",
            teacherId: "user-A1",
            effectiveFrom: "2026-04-01",
            effectiveTo: null,
            isActive: true,
            teacher: { id: "user-A1", email: "priya.sharma@school-a.edu" },
            section: { id: "sec-A1", name: "A" },
          },
        ]),
      },
      academicYears: {
        findFirst: vi.fn(async () => ({ id: "ay-1", schoolId: activeSessionRef.current?.schoolId, isActive: true })),
        findMany: vi.fn(async () => [{ id: "ay-1", schoolId: activeSessionRef.current?.schoolId, isActive: true }]),
      },
      classTeacherAssignments: {
        findFirst: vi.fn(async () => null),
        findMany: vi.fn(async () => []),
      },
    },
    insert: vi.fn(() => createChainable()),
    update: vi.fn(() => createChainable()),
    delete: vi.fn(() => createChainable()),
    select: vi.fn(() => createChainable()),
  };

  return {
    activeSessionRef,
    mockTwoSchoolStore,
    withTenantExecutions,
    clearTeacherScopeCacheMock,
    mockClassesFindFirst,
    mockSectionsFindFirst,
    mockClassSubjectsFindFirst,
    mockSectionSubjectTeachersFindFirst,
    mockSubjectsFindFirst,
    mockTx,
  };
});

vi.mock("@/lib/requestContext", () => ({
  getClientRequestContext: vi.fn(() => ({ ipAddress: "127.0.0.1", userAgent: "vitest" })),
}));

vi.mock("@/lib/teacherEventEngine/scopeResolver", () => ({
  clearTeacherScopeCache: vi.fn(() => clearTeacherScopeCacheMock()),
}));

vi.mock("@/lib/hr/teachingStaffService", () => ({
  getCanonicalTeachingStaff: vi.fn(async (schoolId: string) => {
    return mockTwoSchoolStore.teachersBySchool[schoolId] || [];
  }),
  invalidateTeachingStaffCache: vi.fn(),
}));

vi.mock("@schoolmitra/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    db: mockTx,
    withTenant: vi.fn(async (schoolId: string, cb: (tx: any) => Promise<any>) => {
      withTenantExecutions.push({ schoolId });
      return cb(mockTx);
    }),
  };
});

import {
  saveSection as saveSectionSvc,
  saveClassSubject as saveClassSubjectSvc,
  getTeachersList as getTeachersListSvc,
} from "@/lib/academics/academicsCoreService";
import {
  getClassWithDetails as getClassWithDetailsSvc,
  getSectionSubjectTeachers as getSectionSubjectTeachersSvc,
  assignSectionTeacher as assignSectionTeacherSvc,
} from "@/lib/academics/classSetupService";

function requireSession(allowedRoles?: readonly string[]) {
  if (!activeSessionRef.current) {
    throw new Error("UNAUTHORIZED");
  }
  if (
    allowedRoles &&
    allowedRoles.length > 0 &&
    !allowedRoles.includes(activeSessionRef.current.role)
  ) {
    throw new Error(
      `FORBIDDEN: requires roles [${allowedRoles.join(", ")}], got ${activeSessionRef.current.role}`,
    );
  }
  return activeSessionRef.current;
}

const ADMIN_ROLES = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const;

const saveSection = async (data: Parameters<typeof saveSectionSvc>[1]) =>
  saveSectionSvc(requireSession(ADMIN_ROLES), data);

const saveClassSubject = async (data: Parameters<typeof saveClassSubjectSvc>[1]) =>
  saveClassSubjectSvc(requireSession(ADMIN_ROLES), data);

const assignSectionTeacher = async (data: Parameters<typeof assignSectionTeacherSvc>[1]) =>
  assignSectionTeacherSvc(requireSession(ADMIN_ROLES), data);

const getTeachersList = async () =>
  getTeachersListSvc(requireSession(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"]).schoolId);

const getClassWithDetails = async (classId: string) =>
  getClassWithDetailsSvc(requireSession(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"]).schoolId, classId);

const getSectionSubjectTeachers = async (classSubjectId: string) =>
  getSectionSubjectTeachersSvc(requireSession(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"]).schoolId, classSubjectId);

describe("S15 Class Hub Assignment Surfaces: Adversarial RBAC & Isolation Suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    withTenantExecutions.length = 0;

    mockClassesFindFirst.mockImplementation(async () => {
      return (
        mockTwoSchoolStore.classes.find(
          (c) => c.schoolId === activeSessionRef.current?.schoolId,
        ) || null
      );
    });

    mockSectionsFindFirst.mockImplementation(async () => {
      return (
        mockTwoSchoolStore.sections.find(
          (s) => s.schoolId === activeSessionRef.current?.schoolId,
        ) || null
      );
    });

    mockClassSubjectsFindFirst.mockImplementation(async () => {
      return (
        mockTwoSchoolStore.classSubjects.find(
          (cs) => cs.schoolId === activeSessionRef.current?.schoolId,
        ) || null
      );
    });

    mockSubjectsFindFirst.mockImplementation(async () => {
      return (
        mockTwoSchoolStore.subjects.find(
          (s) => s.schoolId === activeSessionRef.current?.schoolId,
        ) || null
      );
    });

    mockSectionSubjectTeachersFindFirst.mockResolvedValue(null);
  });

  describe("1. RBAC Guard Matrix", () => {
    const allowedRoles = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"];
    const deniedRoles = [
      "TEACHER",
      "HR_MANAGER",
      "ACCOUNTANT",
      "STUDENT",
      "PARENT",
      "DRIVER",
    ];

    describe("saveSection (update class teacher on existing section)", () => {
      it.each(allowedRoles)("permits allowed role: %s", async (role) => {
        activeSessionRef.current = {
          userId: `user-${role}`,
          role,
          schoolId: "school-A",
          email: `${role.toLowerCase()}@school-a.edu`,
        };

        const result = await saveSection({
          id: "sec-A1",
          classId: "class-A1",
          name: "A",
          capacity: 40,
          classTeacherId: "user-A1",
          roomNumber: "101",
        });

        expect(result).toEqual({ success: true });
        expect(clearTeacherScopeCacheMock).toHaveBeenCalled();
      });

      it.each(deniedRoles)("denies unprivileged role: %s", async (role) => {
        activeSessionRef.current = {
          userId: `user-${role}`,
          role,
          schoolId: "school-A",
          email: `${role.toLowerCase()}@school-a.edu`,
        };

        await expect(
          saveSection({
            id: "sec-A1",
            classId: "class-A1",
            name: "A",
            classTeacherId: "user-A1",
          }),
        ).rejects.toThrow(/FORBIDDEN/);
      });

      it("fails closed when unauthenticated", async () => {
        activeSessionRef.current = null;
        await expect(
          saveSection({
            id: "sec-A1",
            classId: "class-A1",
            name: "A",
            classTeacherId: "user-A1",
          }),
        ).rejects.toThrow(/UNAUTHORIZED/);
      });
    });

    describe("saveClassSubject (update lead teacher on existing subject)", () => {
      it.each(allowedRoles)("permits allowed role: %s", async (role) => {
        activeSessionRef.current = {
          userId: `user-${role}`,
          role,
          schoolId: "school-A",
          email: `${role.toLowerCase()}@school-a.edu`,
        };

        const result = await saveClassSubject({
          id: "cs-A1",
          classId: "class-A1",
          subjectId: "sub-A1",
          assignedTeacherId: "user-A1",
        });

        expect(result).toEqual({ success: true });
        expect(clearTeacherScopeCacheMock).toHaveBeenCalled();
      });

      it.each(deniedRoles)("denies unprivileged role: %s", async (role) => {
        activeSessionRef.current = {
          userId: `user-${role}`,
          role,
          schoolId: "school-A",
          email: `${role.toLowerCase()}@school-a.edu`,
        };

        await expect(
          saveClassSubject({
            id: "cs-A1",
            classId: "class-A1",
            subjectId: "sub-A1",
            assignedTeacherId: "user-A1",
          }),
        ).rejects.toThrow(/FORBIDDEN/);
      });

      it("fails closed when unauthenticated", async () => {
        activeSessionRef.current = null;
        await expect(
          saveClassSubject({
            id: "cs-A1",
            classId: "class-A1",
            subjectId: "sub-A1",
            assignedTeacherId: "user-A1",
          }),
        ).rejects.toThrow(/UNAUTHORIZED/);
      });
    });

    describe("assignSectionTeacher (section-level teacher override)", () => {
      it.each(allowedRoles)("permits allowed role: %s", async (role) => {
        activeSessionRef.current = {
          userId: `user-${role}`,
          role,
          schoolId: "school-A",
          email: `${role.toLowerCase()}@school-a.edu`,
        };

        const result = await assignSectionTeacher({
          classSubjectId: "cs-A1",
          sectionId: "sec-A1",
          teacherId: "user-A1",
        });

        expect(result).toEqual({ success: true });
        expect(clearTeacherScopeCacheMock).toHaveBeenCalled();
      });

      it.each(deniedRoles)("denies unprivileged role: %s", async (role) => {
        activeSessionRef.current = {
          userId: `user-${role}`,
          role,
          schoolId: "school-A",
          email: `${role.toLowerCase()}@school-a.edu`,
        };

        await expect(
          assignSectionTeacher({
            classSubjectId: "cs-A1",
            sectionId: "sec-A1",
            teacherId: "user-A1",
          }),
        ).rejects.toThrow(/FORBIDDEN/);
      });
    });
  });

  describe("2. Multi-Tenant Partitioning & Isolation", () => {
    it("School A admin cannot update section of School B", async () => {
      activeSessionRef.current = {
        userId: "admin-A1",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      mockClassesFindFirst.mockResolvedValueOnce(null);

      await expect(
        saveSection({
          id: "sec-B1",
          classId: "class-B1",
          name: "A",
          classTeacherId: "user-A1",
        }),
      ).rejects.toThrow("Invalid class specified");
    });

    it("School A admin cannot update subject of School B", async () => {
      activeSessionRef.current = {
        userId: "admin-A1",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      mockClassesFindFirst.mockResolvedValueOnce(null);

      await expect(
        saveClassSubject({
          id: "cs-B1",
          classId: "class-B1",
          subjectId: "sub-B1",
          assignedTeacherId: "user-A1",
        }),
      ).rejects.toThrow("Invalid class specified");
    });

    it("getTeachersList in School A strictly excludes School B teachers", async () => {
      activeSessionRef.current = {
        userId: "admin-A1",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      const teachersA = await getTeachersList();

      expect(teachersA.length).toBe(2);
      expect(teachersA.map((t) => t.email)).toContain("priya.sharma@school-a.edu");
      expect(teachersA.map((t) => t.email)).toContain("rajesh.kumar@school-a.edu");
      expect(teachersA.map((t) => t.email)).not.toContain("kavita.rao@school-b.edu");
      expect(teachersA[0]?.displayName).toBe("Priya Sharma (NH-T01)");
    });
  });

  describe("3. Identity Resolution & Data Enrichment", () => {
    it("getClassWithDetails enriches sections and subjects with canonical displayName", async () => {
      activeSessionRef.current = {
        userId: "admin-A1",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      mockClassesFindFirst.mockResolvedValueOnce({
        id: "class-A1",
        displayName: "Class 1",
        sections: [
          {
            id: "sec-A1",
            name: "A",
            classTeacher: { id: "user-A1", email: "priya.sharma@school-a.edu" },
          },
        ],
        classSubjects: [
          {
            id: "cs-A1",
            subjectId: "sub-A1",
            subject: { name: "Mathematics", code: "MTH01" },
            teacher: { id: "user-A2", email: "rajesh.kumar@school-a.edu" },
          },
        ],
      });

      const cls = await getClassWithDetails("class-A1");

      expect(cls).not.toBeNull();
      expect(cls?.sections[0].classTeacher?.displayName).toBe("Priya Sharma (NH-T01)");
      expect(cls?.sections[0].classTeacher?.name).toBe("Priya Sharma");
      expect(cls?.classSubjects[0].teacher?.displayName).toBe("Rajesh Kumar (NH-T02)");
      expect(cls?.classSubjects[0].teacher?.name).toBe("Rajesh Kumar");
    });

    it("getSectionSubjectTeachers enriches section override records with displayName", async () => {
      activeSessionRef.current = {
        userId: "admin-A1",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      const records = await getSectionSubjectTeachers("cs-A1");

      expect(records.length).toBeGreaterThan(0);
      const teacher = records[0]?.teacher as { displayName?: string; name?: string } | null;
      expect(teacher?.displayName).toBe("Priya Sharma (NH-T01)");
      expect(teacher?.name).toBe("Priya Sharma");
    });
  });

  describe("4. Downstream Reflection & Cache Invalidation", () => {
    it("all assignment edits invalidate teacher scope cache immediately", async () => {
      activeSessionRef.current = {
        userId: "admin-A1",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      await saveSection({
        id: "sec-A1",
        classId: "class-A1",
        name: "A",
        classTeacherId: "user-A1",
      });
      expect(clearTeacherScopeCacheMock).toHaveBeenCalled();
      const countAfterSaveSection = clearTeacherScopeCacheMock.mock.calls.length;

      await saveClassSubject({
        id: "cs-A1",
        classId: "class-A1",
        subjectId: "sub-A1",
        assignedTeacherId: "user-A1",
      });
      expect(clearTeacherScopeCacheMock.mock.calls.length).toBeGreaterThan(countAfterSaveSection);
      const countAfterSaveSubject = clearTeacherScopeCacheMock.mock.calls.length;

      await assignSectionTeacher({
        classSubjectId: "cs-A1",
        sectionId: "sec-A1",
        teacherId: "user-A2",
      });
      expect(clearTeacherScopeCacheMock.mock.calls.length).toBeGreaterThan(countAfterSaveSubject);
    });
  });
});
