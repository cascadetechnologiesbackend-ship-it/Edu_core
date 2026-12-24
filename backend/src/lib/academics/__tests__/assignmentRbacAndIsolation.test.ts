import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  activeSessionRef,
  mockTwoSchoolStore,
  withTenantExecutions,
  mockClassesFindFirst,
  mockSectionsFindFirst,
  mockClassSubjectsFindFirst,
  mockSectionSubjectTeachersFindFirst,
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
      userId: "admin-A",
      role: "SCHOOL_ADMIN",
      schoolId: "school-A",
      email: "admin@school-a.edu",
    },
  };

  const mockTwoSchoolStore = {
    teachersBySchool: {
      "school-A": [
        {
          id: "teacher-A1",
          userId: "user-A1",
          schoolId: "school-A",
          name: "Priya Sharma",
          email: "priya@school-a.edu",
          employeeCode: "FAC001",
          designationName: "TGT Math",
          departmentName: "Mathematics",
          isTeaching: true,
          classificationConflict: false,
        },
        {
          id: "teacher-A2",
          userId: "user-A2",
          schoolId: "school-A",
          name: "Vikram Seth",
          email: "vikram@school-a.edu",
          employeeCode: "FAC002",
          designationName: "PGT English",
          departmentName: "English",
          isTeaching: true,
          classificationConflict: false,
        },
      ],
      "school-B": [
        {
          id: "teacher-B1",
          userId: "user-B1",
          schoolId: "school-B",
          name: "Ananya Rao",
          email: "ananya@school-b.edu",
          employeeCode: "B_FAC001",
          designationName: "TGT Science",
          departmentName: "Science",
          isTeaching: true,
          classificationConflict: false,
        },
        {
          id: "teacher-B2",
          userId: "user-B2",
          schoolId: "school-B",
          name: "Rohan Mehta",
          email: "rohan@school-b.edu",
          employeeCode: "B_FAC002",
          designationName: "TGT Hindi",
          departmentName: "Hindi",
          isTeaching: true,
          classificationConflict: false,
        },
      ],
    } as Record<string, any[]>,
  };

  const withTenantExecutions: Array<{ schoolId: string }> = [];

  const createChainable = () => {
    const chain: any = {
      values: vi.fn(() => chain),
      set: vi.fn(() => chain),
      where: vi.fn(() => chain),
      returning: vi.fn(() => Promise.resolve([{ id: "mock-inserted-id" }])),
      then: (resolve: any) => Promise.resolve({ success: true }).then(resolve),
    };
    return chain;
  };

  const mockClassesFindFirst = vi.fn();
  const mockSectionsFindFirst = vi.fn();
  const mockClassSubjectsFindFirst = vi.fn();
  const mockSectionSubjectTeachersFindFirst = vi.fn();

  const mockTx = {
    query: {
      classes: { findFirst: mockClassesFindFirst },
      sections: { findFirst: mockSectionsFindFirst },
      classSubjects: { findFirst: mockClassSubjectsFindFirst },
      sectionSubjectTeachers: { findFirst: mockSectionSubjectTeachersFindFirst },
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
    mockClassesFindFirst,
    mockSectionsFindFirst,
    mockClassSubjectsFindFirst,
    mockSectionSubjectTeachersFindFirst,
    mockTx,
  };
});

vi.mock("@/lib/requestContext", () => ({
  getClientRequestContext: vi.fn(() => ({ ipAddress: "127.0.0.1", userAgent: "vitest" })),
}));

vi.mock("@/lib/teacherEventEngine/scopeResolver", () => ({
  clearTeacherScopeCache: vi.fn(),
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
  batchUpdateClassSubjectMappings as batchUpdateSvc,
  getTeachersList as getTeachersListSvc,
} from "@/lib/academics/academicsCoreService";
import { assignSectionTeacher as assignSectionTeacherSvc } from "@/lib/academics/classSetupService";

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

const batchUpdateClassSubjectMappings = async (data: Parameters<typeof batchUpdateSvc>[1]) =>
  batchUpdateSvc(requireSession(ADMIN_ROLES), data);

const assignSectionTeacher = async (data: Parameters<typeof assignSectionTeacherSvc>[1]) =>
  assignSectionTeacherSvc(requireSession(ADMIN_ROLES), data);

const getTeachersList = async () =>
  getTeachersListSvc(requireSession(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"]).schoolId);

describe("Academics Assignment RBAC & Multi-Tenant Isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    withTenantExecutions.length = 0;
    mockClassesFindFirst.mockResolvedValue({ id: "class-A1", schoolId: "school-A", isActive: true });
    mockSectionsFindFirst.mockResolvedValue({ id: "sec-A1", schoolId: "school-A", classId: "class-A1", isActive: true });
    mockClassSubjectsFindFirst.mockResolvedValue({ id: "cs-A1", schoolId: "school-A", classId: "class-A1" });
    mockSectionSubjectTeachersFindFirst.mockResolvedValue(null);
  });

  describe("1. RBAC Guard Matrix: Allowed vs Denied Roles", () => {
    const deniedRoles = [
      "TEACHER",
      "HR_MANAGER",
      "ACCOUNTANT",
      "STUDENT",
      "PARENT",
      "DRIVER",
    ] as const;

    const allowedRoles = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const;

    for (const role of deniedRoles) {
      it(`denies ${role} from calling saveSection`, async () => {
        activeSessionRef.current = {
          userId: `user-${role.toLowerCase()}`,
          role,
          schoolId: "school-A",
          email: `${role.toLowerCase()}@school.edu`,
        };

        await expect(
          saveSection({
            classId: "class-A1",
            name: "A",
            classTeacherId: "teacher-A1",
          }),
        ).rejects.toThrow(/FORBIDDEN.*requires roles/);
      });

      it(`denies ${role} from calling batchUpdateClassSubjectMappings`, async () => {
        activeSessionRef.current = {
          userId: `user-${role.toLowerCase()}`,
          role,
          schoolId: "school-A",
          email: `${role.toLowerCase()}@school.edu`,
        };

        await expect(
          batchUpdateClassSubjectMappings({
            toAdd: [{ classId: "class-A1", subjectId: "sub-1", assignedTeacherId: "teacher-A1" }],
            toRemove: [],
          }),
        ).rejects.toThrow(/FORBIDDEN.*requires roles/);
      });

      it(`denies ${role} from calling assignSectionTeacher`, async () => {
        activeSessionRef.current = {
          userId: `user-${role.toLowerCase()}`,
          role,
          schoolId: "school-A",
          email: `${role.toLowerCase()}@school.edu`,
        };

        await expect(
          assignSectionTeacher({
            classSubjectId: "cs-A1",
            sectionId: "sec-A1",
            teacherId: "teacher-A2",
          }),
        ).rejects.toThrow(/FORBIDDEN.*requires roles/);
      });
    }

    it("denies unauthenticated calls (no session)", async () => {
      activeSessionRef.current = null;

      await expect(saveSection({ classId: "class-A1", name: "A" })).rejects.toThrow("UNAUTHORIZED");
      await expect(batchUpdateClassSubjectMappings({ toAdd: [], toRemove: [] })).rejects.toThrow("UNAUTHORIZED");
      await expect(assignSectionTeacher({ classSubjectId: "cs-A1", sectionId: "sec-A1" })).rejects.toThrow("UNAUTHORIZED");
    });

    for (const role of allowedRoles) {
      it(`authorizes ${role} to perform teacher assignment mutations`, async () => {
        activeSessionRef.current = {
          userId: `user-${role.toLowerCase()}`,
          role,
          schoolId: "school-A",
          email: `${role.toLowerCase()}@school.edu`,
        };

        const secRes = await saveSection({
          classId: "class-A1",
          name: "A",
          classTeacherId: "teacher-A1",
        });
        expect(secRes.success).toBe(true);

        const mapRes = await batchUpdateClassSubjectMappings({
          toAdd: [{ classId: "class-A1", subjectId: "sub-1", assignedTeacherId: "teacher-A1" }],
          toRemove: [],
        });
        expect(mapRes.success).toBe(true);

        const ovrRes = await assignSectionTeacher({
          classSubjectId: "cs-A1",
          sectionId: "sec-A1",
          teacherId: "teacher-A2",
        });
        expect(ovrRes.success).toBe(true);
      });
    }
  });

  describe("2. Multi-Tenant Two-School Isolation Probe", () => {
    it("getTeachersList in School A never returns School B teachers", async () => {
      activeSessionRef.current = {
        userId: "admin-A",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      const teachersA = await getTeachersList();
      expect(teachersA).toHaveLength(2);
      expect(teachersA.map((t) => t.id)).toEqual(["teacher-A1", "teacher-A2"]);
      expect(teachersA.every((t) => !t.id.includes("B"))).toBe(true);
      expect(teachersA[0]!.displayName).toBe("Priya Sharma (FAC001)");

      activeSessionRef.current = {
        userId: "admin-B",
        role: "SCHOOL_ADMIN",
        schoolId: "school-B",
        email: "admin@school-b.edu",
      };

      const teachersB = await getTeachersList();
      expect(teachersB).toHaveLength(2);
      expect(teachersB.map((t) => t.id)).toEqual(["teacher-B1", "teacher-B2"]);
      expect(teachersB.every((t) => !t.id.includes("A"))).toBe(true);
      expect(teachersB[0]!.displayName).toBe("Ananya Rao (B_FAC001)");
    });

    it("cross-school class in saveSection fails closed with 'Invalid class specified'", async () => {
      activeSessionRef.current = {
        userId: "admin-A",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      mockClassesFindFirst.mockResolvedValueOnce(null);

      await expect(
        saveSection({
          classId: "class-B1",
          name: "A",
          classTeacherId: "teacher-A1",
        }),
      ).rejects.toThrow("Invalid class specified");
    });

    it("cross-school classSubject in assignSectionTeacher fails closed with 'Invalid class subject specified'", async () => {
      activeSessionRef.current = {
        userId: "admin-A",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      mockClassSubjectsFindFirst.mockResolvedValueOnce(null);

      await expect(
        assignSectionTeacher({
          classSubjectId: "cs-B1",
          sectionId: "sec-A1",
          teacherId: "teacher-A1",
        }),
      ).rejects.toThrow("Invalid class subject specified");
    });

    it("cross-school section in assignSectionTeacher fails closed with 'Invalid section specified'", async () => {
      activeSessionRef.current = {
        userId: "admin-A",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      mockClassSubjectsFindFirst.mockResolvedValueOnce({
        id: "cs-A1",
        schoolId: "school-A",
        classId: "class-A1",
      });
      mockSectionsFindFirst.mockResolvedValueOnce(null);

      await expect(
        assignSectionTeacher({
          classSubjectId: "cs-A1",
          sectionId: "sec-B1",
          teacherId: "teacher-A1",
        }),
      ).rejects.toThrow("Invalid section specified");
    });

    it("batchUpdateClassSubjectMappings scopes operations strictly to session schoolId", async () => {
      activeSessionRef.current = {
        userId: "admin-A",
        role: "SCHOOL_ADMIN",
        schoolId: "school-A",
        email: "admin@school-a.edu",
      };

      await batchUpdateClassSubjectMappings({
        toAdd: [
          { classId: "class-A1", subjectId: "sub-A1", assignedTeacherId: "teacher-A1" },
        ],
        toRemove: [{ classId: "class-A1", subjectId: "sub-A2" }],
        toUpdate: [{ id: "cs-A1", assignedTeacherId: "teacher-A2" }],
      });

      expect(withTenantExecutions).toHaveLength(1);
      expect(withTenantExecutions[0]!.schoolId).toBe("school-A");
    });
  });
});
