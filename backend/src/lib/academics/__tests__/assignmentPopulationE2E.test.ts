import { describe, it, expect, vi, beforeEach } from "vitest";

const {
  activeSessionRef,
  e2eDatastore,
  mockTx,
  mockClassesFindFirst,
  mockSectionsFindFirst,
  mockClassSubjectsFindFirst,
  mockSectionSubjectTeachersFindFirst,
  mockStaffFindMany,
  mockRolesFindFirst,
  mockUserRolesFindMany,
} = vi.hoisted(() => {
  const activeSessionRef = {
    current: {
      userId: "user-admin-01",
      role: "SCHOOL_ADMIN",
      schoolId: "school-e2e-123",
      email: "admin@school.edu",
    },
  };

  const e2eDatastore = {
    schoolId: "school-e2e-123",
    teachers: [
      {
        id: "staff-priya-01",
        userId: "user-priya-01",
        schoolId: "school-e2e-123",
        employeeCode: "FAC001",
        firstName: "Priya",
        lastName: "Sharma",
        firstNameEncrypted: "Priya",
        lastNameEncrypted: "Sharma",
        emailEncrypted: "priya@school.edu",
        isActive: true,
        leaveStatus: "ACTIVE",
        designation: { id: "desig-tgt-math", name: "TGT Mathematics", isTeaching: true },
        department: { id: "dept-math-1", name: "Mathematics" },
        user: { id: "user-priya-01", email: "priya@school.edu", isActive: true },
      },
      {
        id: "staff-vikram-02",
        userId: "user-vikram-02",
        schoolId: "school-e2e-123",
        employeeCode: "FAC002",
        firstName: "Vikram",
        lastName: "Seth",
        firstNameEncrypted: "Vikram",
        lastNameEncrypted: "Seth",
        emailEncrypted: "vikram@school.edu",
        isActive: true,
        leaveStatus: "ACTIVE",
        designation: { id: "desig-tgt-math", name: "TGT Mathematics", isTeaching: true },
        department: { id: "dept-math-1", name: "Mathematics" },
        user: { id: "user-vikram-02", email: "vikram@school.edu", isActive: true },
      },
    ],
    classes: [
      { id: "class-8", schoolId: "school-e2e-123", displayName: "Class 8", isActive: true },
    ],
    sections: [
      { id: "sec-8a", schoolId: "school-e2e-123", classId: "class-8", name: "A", classTeacherId: null as string | null, isActive: true },
      { id: "sec-8b", schoolId: "school-e2e-123", classId: "class-8", name: "B", classTeacherId: null as string | null, isActive: true },
    ],
    classSubjects: [
      {
        id: "cs-math-8",
        schoolId: "school-e2e-123",
        classId: "class-8",
        subjectId: "sub-math",
        assignedTeacherId: null as string | null,
        periodsPerWeek: 6,
        isElective: false,
        class: { displayName: "Class 8" },
        subject: { name: "Mathematics" },
        teacher: null as any,
      },
    ],
    sectionSubjectTeachers: [] as any[],
  };

  const createChainable = () => {
    let lastInsertedId = "generated-id";
    const chain: any = {
      values: vi.fn((vals: any) => {
        const items = Array.isArray(vals) ? vals : [vals];
        for (const v of items) {
          if (v?.classId && v?.subjectId) {
            const existing = e2eDatastore.classSubjects.find(
              (cs) => cs.classId === v.classId && cs.subjectId === v.subjectId,
            );
            if (existing) {
              existing.assignedTeacherId = v.assignedTeacherId || null;
              lastInsertedId = existing.id;
            } else {
              lastInsertedId = "cs-math-8";
              e2eDatastore.classSubjects.push({
                id: "cs-math-8",
                schoolId: e2eDatastore.schoolId,
                classId: v.classId,
                subjectId: v.subjectId,
                assignedTeacherId: v.assignedTeacherId || null,
                periodsPerWeek: v.periodsPerWeek || 6,
                isElective: false,
                class: { displayName: "Class 8" },
                subject: { name: "Mathematics" },
                teacher: null,
              });
            }
          }
          if (v?.classSubjectId && v?.sectionId) {
            const sstId = `sst-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            lastInsertedId = sstId;
            e2eDatastore.sectionSubjectTeachers.push({
              id: sstId,
              ...v,
              isActive: true,
              effectiveTo: null,
            });
          }
        }
        return chain;
      }),
      set: vi.fn((vals: any) => {
        if (vals.assignedTeacherId !== undefined) {
          const cs = e2eDatastore.classSubjects.find((c) => c.id === "cs-math-8");
          if (cs) cs.assignedTeacherId = vals.assignedTeacherId;
        }
        if (vals.classTeacherId !== undefined) {
          const sec = e2eDatastore.sections.find((s) => s.id === "sec-8a");
          if (sec) sec.classTeacherId = vals.classTeacherId;
        }
        return chain;
      }),
      from: vi.fn(() => chain),
      leftJoin: vi.fn(() => chain),
      innerJoin: vi.fn(() => chain),
      groupBy: vi.fn(() => chain),
      orderBy: vi.fn(() => chain),
      where: vi.fn(() => chain),
      returning: vi.fn(() => Promise.resolve([{ id: lastInsertedId }])),
      then: (resolve: any) => Promise.resolve([{ c: 0, count: 0, id: "res" }]).then(resolve),
    };
    return chain;
  };

  const mockClassesFindFirst = vi.fn();
  const mockSectionsFindFirst = vi.fn();
  const mockClassSubjectsFindFirst = vi.fn();
  const mockSectionSubjectTeachersFindFirst = vi.fn();
  const mockStaffFindMany = vi.fn();
  const mockRolesFindFirst = vi.fn();
  const mockUserRolesFindMany = vi.fn();

  const mockTx = {
    query: {
      classes: {
        findFirst: mockClassesFindFirst,
        findMany: vi.fn(async () => e2eDatastore.classes),
      },
      sections: {
        findFirst: mockSectionsFindFirst,
        findMany: vi.fn(async () => e2eDatastore.sections),
      },
      classSubjects: {
        findFirst: mockClassSubjectsFindFirst,
        findMany: vi.fn(async () => e2eDatastore.classSubjects),
      },
      sectionSubjectTeachers: {
        findFirst: mockSectionSubjectTeachersFindFirst,
        findMany: vi.fn(async () => e2eDatastore.sectionSubjectTeachers),
      },
      timetablePeriods: {
        findMany: vi.fn(async () => []),
      },
      staff: {
        findMany: mockStaffFindMany,
        findFirst: vi.fn(async () => e2eDatastore.teachers[0]),
      },
      roles: {
        findFirst: mockRolesFindFirst,
      },
      userRoles: {
        findMany: mockUserRolesFindMany,
      },
      leaveRequests: {
        findMany: vi.fn(async () => []),
      },
      academicYears: {
        findFirst: vi.fn(async () => ({ id: "ay-2026", schoolId: "school-e2e-123", isActive: true })),
        findMany: vi.fn(async () => [{ id: "ay-2026", schoolId: "school-e2e-123", isActive: true }]),
      },
      schools: {
        findFirst: vi.fn(async () => ({ id: "school-e2e-123", featureFlags: {} })),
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
    e2eDatastore,
    mockTx,
    mockClassesFindFirst,
    mockSectionsFindFirst,
    mockClassSubjectsFindFirst,
    mockSectionSubjectTeachersFindFirst,
    mockStaffFindMany,
    mockRolesFindFirst,
    mockUserRolesFindMany,
  };
});

vi.mock("@/lib/requestContext", () => ({
  getClientRequestContext: vi.fn(() => ({ ipAddress: "127.0.0.1", userAgent: "vitest" })),
}));

vi.mock("@/lib/encryption", () => ({
  decryptData: vi.fn((val: string) => val),
  encryptData: vi.fn((val: string) => val),
}));

vi.mock("@/lib/teacherEventEngine/scopeResolver", () => ({
  clearTeacherScopeCache: vi.fn(),
}));

vi.mock("@schoolmitra/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    db: mockTx,
    withTenant: vi.fn(async (_schoolId: string, cb: (tx: any) => Promise<any>) => cb(mockTx)),
  };
});

vi.mock("@schoolmitra/database/tenant", () => ({
  withTenant: vi.fn(async (_schoolId: string, cb: (tx: any) => Promise<any>) => cb(mockTx)),
}));

import { getCanonicalTeachingStaff, invalidateTeachingStaffCache } from "@/lib/hr/teachingStaffService";
import {
  getTeachersList as getTeachersListSvc,
  batchUpdateClassSubjectMappings as batchUpdateSvc,
  saveSection as saveSectionSvc,
} from "@/lib/academics/academicsCoreService";
import { assignSectionTeacher as assignSectionTeacherSvc } from "@/lib/academics/classSetupService";
import { assertTeacherTeaches } from "@/lib/examPermissions";
import { getTeacherWorkloadReport as getWorkloadSvc } from "@/lib/academics/reportsService";

const getTeachersList = () => getTeachersListSvc(activeSessionRef.current.schoolId);
const batchUpdateClassSubjectMappings = (data: Parameters<typeof batchUpdateSvc>[1]) =>
  batchUpdateSvc(activeSessionRef.current, data);
const saveSection = (data: Parameters<typeof saveSectionSvc>[1]) =>
  saveSectionSvc(activeSessionRef.current, data);
const assignSectionTeacher = (data: Parameters<typeof assignSectionTeacherSvc>[1]) =>
  assignSectionTeacherSvc(activeSessionRef.current, data);
const getTeacherWorkloadReport = () => getWorkloadSvc(activeSessionRef.current);

describe("End-to-End Academics Teacher Assignment Population & Cross-Surface Reflection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateTeachingStaffCache(e2eDatastore.schoolId);
    e2eDatastore.sections[0]!.classTeacherId = null;
    e2eDatastore.sections[1]!.classTeacherId = null;
    e2eDatastore.classSubjects[0]!.assignedTeacherId = null;
    e2eDatastore.sectionSubjectTeachers.length = 0;

    mockStaffFindMany.mockResolvedValue(e2eDatastore.teachers);
    mockRolesFindFirst.mockResolvedValue({ id: "role-teacher", name: "TEACHER" });
    mockUserRolesFindMany.mockResolvedValue([
      { userId: "user-priya-01", roleId: "role-teacher" },
      { userId: "user-vikram-02", roleId: "role-teacher" },
    ]);
    mockClassesFindFirst.mockResolvedValue(e2eDatastore.classes[0]);
    mockSectionsFindFirst.mockResolvedValue(e2eDatastore.sections[0]);
    mockClassSubjectsFindFirst.mockResolvedValue(e2eDatastore.classSubjects[0]);
    mockSectionSubjectTeachersFindFirst.mockResolvedValue(null);
  });

  it("populates canonical teachers through dropdown -> lead -> section override -> class teacher -> exam perms -> workload", async () => {
    const canonicalStaff = await getCanonicalTeachingStaff(e2eDatastore.schoolId);
    expect(canonicalStaff).toHaveLength(2);
    expect(canonicalStaff[0]!.name).toBe("Priya Sharma");
    expect(canonicalStaff[0]!.employeeCode).toBe("FAC001");
    expect(canonicalStaff[0]!.classificationConflict).toBe(false);

    const teacherDropdownList = await getTeachersList();
    expect(teacherDropdownList).toHaveLength(2);
    expect(teacherDropdownList[0]!.displayName).toBe("Priya Sharma (FAC001)");
    expect(teacherDropdownList[1]!.displayName).toBe("Vikram Seth (FAC002)");

    mockClassSubjectsFindFirst.mockResolvedValueOnce(null);
    const mappingResult = await batchUpdateClassSubjectMappings({
      toAdd: [
        {
          classId: "class-8",
          subjectId: "sub-math",
          assignedTeacherId: "user-priya-01",
          periodsPerWeek: 6,
          isElective: false,
        },
      ],
      toRemove: [],
    });
    expect(mappingResult.success).toBe(true);
    expect(e2eDatastore.classSubjects[0]!.assignedTeacherId).toBe("user-priya-01");

    mockSectionsFindFirst.mockResolvedValueOnce(e2eDatastore.sections[1]);
    const overrideResult = await assignSectionTeacher({
      classSubjectId: "cs-math-8",
      sectionId: "sec-8b",
      teacherId: "user-vikram-02",
      effectiveFrom: "2026-04-01",
    });
    expect(overrideResult.success).toBe(true);
    const sec8bOverride = e2eDatastore.sectionSubjectTeachers.find(
      (sst) => sst.sectionId === "sec-8b" && sst.teacherId === "user-vikram-02",
    );
    expect(sec8bOverride).toBeDefined();
    expect(sec8bOverride!.teacherId).toBe("user-vikram-02");
    expect(sec8bOverride!.sectionId).toBe("sec-8b");

    const sectionResult = await saveSection({
      id: "sec-8a",
      classId: "class-8",
      name: "A",
      classTeacherId: "user-priya-01",
    });
    expect(sectionResult.success).toBe(true);
    expect(e2eDatastore.sections[0]!.classTeacherId).toBe("user-priya-01");

    expect(e2eDatastore.sections[0]!.classTeacherId).toBe("user-priya-01");
    expect(
      e2eDatastore.sectionSubjectTeachers.some(
        (sst) => sst.sectionId === "sec-8b" && sst.teacherId === "user-vikram-02",
      ),
    ).toBe(true);

    const priya8AGrading = await assertTeacherTeaches({
      teacherId: "user-priya-01",
      schoolId: e2eDatastore.schoolId,
      classId: "class-8",
      subjectId: "sub-math",
      sectionId: "sec-8a",
    });
    expect(priya8AGrading).toBe(true);

    mockSectionSubjectTeachersFindFirst.mockResolvedValueOnce({
      id: "sst-1",
      schoolId: e2eDatastore.schoolId,
      classSubjectId: "cs-math-8",
      sectionId: "sec-8b",
      teacherId: "user-vikram-02",
      isActive: true,
    });
    const vikram8BGrading = await assertTeacherTeaches({
      teacherId: "user-vikram-02",
      schoolId: e2eDatastore.schoolId,
      classId: "class-8",
      subjectId: "sub-math",
      sectionId: "sec-8b",
    });
    expect(vikram8BGrading).toBe(true);

    mockSectionSubjectTeachersFindFirst.mockResolvedValueOnce({
      id: "sst-1",
      schoolId: e2eDatastore.schoolId,
      classSubjectId: "cs-math-8",
      sectionId: "sec-8b",
      teacherId: "user-vikram-02",
      isActive: true,
    });
    const priya8BGrading = await assertTeacherTeaches({
      teacherId: "user-priya-01",
      schoolId: e2eDatastore.schoolId,
      classId: "class-8",
      subjectId: "sub-math",
      sectionId: "sec-8b",
    });
    expect(priya8BGrading).toBe(false);

    e2eDatastore.classSubjects[0]!.teacher = {
      id: "user-priya-01",
      email: "priya@school.edu",
    };
    for (const sst of e2eDatastore.sectionSubjectTeachers) {
      sst.teacher =
        sst.teacherId === "user-vikram-02"
          ? { id: "user-vikram-02", email: "vikram@school.edu" }
          : { id: "user-priya-01", email: "priya@school.edu" };
      sst.classSubject = e2eDatastore.classSubjects[0];
    }

    const workloadReport = await getTeacherWorkloadReport();
    expect(workloadReport).toBeInstanceOf(Array);
    expect(workloadReport.length).toBeGreaterThanOrEqual(1);

    const priyaWorkload = workloadReport.find((w) => w.teacherId === "user-priya-01");
    expect(priyaWorkload).toBeDefined();
    expect(priyaWorkload!.totalPeriodsPerWeek).toBe(6);
    expect(priyaWorkload!.subjectCount).toBe(1);

    const vikramWorkload = workloadReport.find((w) => w.teacherId === "user-vikram-02");
    expect(vikramWorkload).toBeDefined();
    expect(vikramWorkload!.totalPeriodsPerWeek).toBe(6);

    expect(e2eDatastore.teachers[0]!.designation.isTeaching).toBe(true);
    expect(e2eDatastore.classSubjects[0]!.assignedTeacherId).toBe(e2eDatastore.teachers[0]!.userId);
    expect(e2eDatastore.sections[0]!.classTeacherId).toBe(e2eDatastore.teachers[0]!.userId);
  });
});
