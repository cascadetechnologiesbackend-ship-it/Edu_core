import { describe, it, expect, vi, beforeEach } from "vitest";

const { sessionState, store, spies } = vi.hoisted(() => {
  const sessionState = {
    userId: "admin-nh",
    role: "SCHOOL_ADMIN",
    schoolId: "school-nh",
    email: "admin@newhorizen.edu",
  };

  const store = {
    classes: [
      {
        id: "class-1",
        schoolId: "school-nh",
        displayName: "Class 1",
        gradeLevel: "CLASS_1",
        academicYearId: "ay-1",
        isActive: true,
      },
    ],
    sections: [
      {
        id: "sec-A",
        schoolId: "school-nh",
        classId: "class-1",
        name: "A",
        capacity: 40,
        classTeacherId: null as string | null,
        roomNumber: "101",
        isActive: true,
      },
    ],
    subjects: [
      {
        id: "sub-math",
        schoolId: "school-nh",
        name: "Mathematics",
        code: "MTH01",
        isActive: true,
      },
    ],
    classSubjects: [
      {
        id: "cs-math",
        schoolId: "school-nh",
        classId: "class-1",
        subjectId: "sub-math",
        assignedTeacherId: null as string | null,
        periodsPerWeek: 5,
        isElective: false,
      },
    ],
    sectionSubjectTeachers: [] as Array<{
      id: string;
      schoolId: string;
      classSubjectId: string;
      sectionId: string;
      teacherId: string | null;
      effectiveFrom: string;
      effectiveTo: string | null;
      isActive: boolean;
    }>,
    teachingStaff: [
      {
        id: "user-priya",
        staffId: "staff-priya",
        schoolId: "school-nh",
        name: "Priya Sharma",
        email: "priya.sharma@newhorizen.edu",
        employeeCode: "NH-T01",
        designationName: "PRT Primary Teacher",
        departmentName: "Primary Wing",
        isTeaching: true,
      },
      {
        id: "user-rajesh",
        staffId: "staff-rajesh",
        schoolId: "school-nh",
        name: "Rajesh Kumar",
        email: "rajesh.kumar@newhorizen.edu",
        employeeCode: "NH-T02",
        designationName: "TGT Mathematics",
        departmentName: "Secondary Wing",
        isTeaching: true,
      },
    ],
  };

  const spies = {
    clearTeacherScopeCache: vi.fn(),
  };

  return { sessionState, store, spies };
});

vi.mock("@/lib/requestContext", () => ({
  getClientRequestContext: vi.fn(() => ({ ipAddress: "127.0.0.1", userAgent: "vitest" })),
}));

vi.mock("@/lib/teacherEventEngine/scopeResolver", () => ({
  clearTeacherScopeCache: vi.fn(() => spies.clearTeacherScopeCache()),
}));

vi.mock("@/lib/hr/teachingStaffService", () => ({
  getCanonicalTeachingStaff: vi.fn(async () => store.teachingStaff),
  invalidateTeachingStaffCache: vi.fn(),
}));

vi.mock("@schoolmitra/database", () => {
  const createChainable = (action: string) => {
    let targetValues: any = null;
    const chain: any = {
      set: vi.fn((vals: any) => {
        targetValues = vals;
        if (vals.classTeacherId !== undefined && store.sections[0]) {
          store.sections[0].classTeacherId = vals.classTeacherId;
        }
        if (vals.assignedTeacherId !== undefined && store.classSubjects[0]) {
          store.classSubjects[0].assignedTeacherId = vals.assignedTeacherId;
        }
        if (vals.teacherId !== undefined && store.sectionSubjectTeachers[0]) {
          store.sectionSubjectTeachers[0].teacherId = vals.teacherId;
        }
        return chain;
      }),
      values: vi.fn((vals: any) => {
        targetValues = vals;
        if (action === "insert-sst" && targetValues && targetValues.classSubjectId) {
          const newRec = {
            id: `sst-${Date.now()}`,
            ...targetValues,
            isActive: true,
          };
          store.sectionSubjectTeachers.push(newRec);
        }
        return chain;
      }),
      where: vi.fn(() => chain),
      returning: vi.fn(() => Promise.resolve([{ id: "inserted" }])),
      then: (resolve: any) => Promise.resolve([{ id: "ok" }]).then(resolve),
    };
    return chain;
  };

  const mockDb = {
    query: {
      classes: {
        findFirst: vi.fn(async () => {
          const cls = store.classes[0];
          if (!cls) return null;
          return {
            ...cls,
            sections: store.sections.map((s) => ({
              ...s,
              classTeacher: s.classTeacherId
                ? store.teachingStaff.find((t) => t.id === s.classTeacherId)
                : null,
            })),
            classSubjects: store.classSubjects.map((cs) => {
              const subj = store.subjects.find((s) => s.id === cs.subjectId);
              const teacher = cs.assignedTeacherId
                ? store.teachingStaff.find((t) => t.id === cs.assignedTeacherId)
                : null;
              return {
                ...cs,
                subject: subj,
                teacher,
              };
            }),
          };
        }),
      },
      sections: {
        findFirst: vi.fn(async () => store.sections[0] || null),
        findMany: vi.fn(async () => store.sections),
      },
      subjects: {
        findFirst: vi.fn(async () => store.subjects[0] || null),
      },
      classSubjects: {
        findFirst: vi.fn(async () => store.classSubjects[0] || null),
      },
      sectionSubjectTeachers: {
        findFirst: vi.fn(async () => {
          return store.sectionSubjectTeachers.find((sst) => !sst.effectiveTo) || null;
        }),
        findMany: vi.fn(async () => {
          return store.sectionSubjectTeachers.map((sst) => {
            const teacher = sst.teacherId
              ? store.teachingStaff.find((t) => t.id === sst.teacherId)
              : null;
            const sec = store.sections.find((s) => s.id === sst.sectionId);
            return {
              ...sst,
              teacher: teacher ? { id: teacher.id, email: teacher.email } : null,
              section: sec ? { id: sec.id, name: sec.name } : null,
            };
          });
        }),
      },
      academicYears: {
        findFirst: vi.fn(async () => ({ id: "ay-1", schoolId: "school-nh", isActive: true })),
        findMany: vi.fn(async () => [{ id: "ay-1", schoolId: "school-nh", isActive: true }]),
      },
      classTeacherAssignments: {
        findFirst: vi.fn(async () => null),
        findMany: vi.fn(async () => []),
      },
    },
    insert: vi.fn(() => createChainable("insert-sst")),
    update: vi.fn(() => createChainable("update-class-subject")),
    delete: vi.fn(() => createChainable("delete")),
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => Promise.resolve([])),
      })),
    })),
  };

  const mockTx = {
    ...mockDb,
    update: vi.fn(() => createChainable("update-class-subject")),
    insert: vi.fn(() => createChainable("insert-sst")),
  };

  return {
    db: mockDb,
    withTenant: vi.fn(async (_schoolId: string, callback: (tx: any) => Promise<any>) => {
      return callback(mockTx);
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

const saveSection = (data: Parameters<typeof saveSectionSvc>[1]) =>
  saveSectionSvc(sessionState, data);
const saveClassSubject = (data: Parameters<typeof saveClassSubjectSvc>[1]) =>
  saveClassSubjectSvc(sessionState, data);
const getTeachersList = () => getTeachersListSvc(sessionState.schoolId);
const getClassWithDetails = (classId: string) =>
  getClassWithDetailsSvc(sessionState.schoolId, classId);
const getSectionSubjectTeachers = (classSubjectId: string) =>
  getSectionSubjectTeachersSvc(sessionState.schoolId, classSubjectId);
const assignSectionTeacher = (data: Parameters<typeof assignSectionTeacherSvc>[1]) =>
  assignSectionTeacherSvc(sessionState, data);

describe("S15 Class Hub Assignment Surfaces: End-to-End Walkthrough", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (store.sections[0]) store.sections[0].classTeacherId = null;
    if (store.classSubjects[0]) store.classSubjects[0].assignedTeacherId = null;
    store.sectionSubjectTeachers.length = 0;
  });

  it("completes full 7-step admin assignment walkthrough with canonical reflection & cache invalidation", async () => {
    const initialClass = await getClassWithDetails("class-1");
    expect(initialClass).not.toBeNull();
    expect(initialClass?.sections[0]?.classTeacher).toBeNull();
    expect(initialClass?.classSubjects[0]?.teacher).toBeNull();

    const initialTeachers = await getTeachersList();
    expect(initialTeachers).toHaveLength(2);
    expect(initialTeachers.map((t) => t.displayName)).toEqual([
      "Priya Sharma (NH-T01)",
      "Rajesh Kumar (NH-T02)",
    ]);

    const assignSectionResult = await saveSection({
      id: "sec-A",
      classId: "class-1",
      name: "A",
      capacity: 40,
      classTeacherId: "user-priya",
      roomNumber: "101",
    });

    expect(assignSectionResult).toEqual({ success: true });
    expect(spies.clearTeacherScopeCache.mock.calls.length).toBeGreaterThanOrEqual(1);
    const afterStep2Calls = spies.clearTeacherScopeCache.mock.calls.length;

    const assignSubjectResult = await saveClassSubject({
      id: "cs-math",
      classId: "class-1",
      subjectId: "sub-math",
      assignedTeacherId: "user-rajesh",
      periodsPerWeek: 5,
    });

    expect(assignSubjectResult).toEqual({ success: true });
    expect(spies.clearTeacherScopeCache.mock.calls.length).toBeGreaterThan(afterStep2Calls);
    const afterStep3Calls = spies.clearTeacherScopeCache.mock.calls.length;

    const overrideResult = await assignSectionTeacher({
      classSubjectId: "cs-math",
      sectionId: "sec-A",
      teacherId: "user-priya",
      effectiveFrom: new Date().toISOString().slice(0, 10),
    });

    expect(overrideResult).toEqual({ success: true });
    expect(spies.clearTeacherScopeCache.mock.calls.length).toBeGreaterThan(afterStep3Calls);

    const updatedClass = await getClassWithDetails("class-1");
    expect(updatedClass).not.toBeNull();

    const sectionTeacher = updatedClass?.sections[0]?.classTeacher;
    expect(sectionTeacher?.displayName).toBe("Priya Sharma (NH-T01)");
    expect(sectionTeacher?.name).toBe("Priya Sharma");

    const leadTeacher = updatedClass?.classSubjects[0]?.teacher;
    expect(leadTeacher?.displayName).toBe("Rajesh Kumar (NH-T02)");
    expect(leadTeacher?.name).toBe("Rajesh Kumar");

    const sectionOverrides = await getSectionSubjectTeachers("cs-math");
    expect(sectionOverrides).toHaveLength(1);
    const overrideTeacher = sectionOverrides[0]?.teacher as { displayName?: string; name?: string } | null;
    expect(overrideTeacher?.displayName).toBe("Priya Sharma (NH-T01)");
    expect(overrideTeacher?.name).toBe("Priya Sharma");

    const sectionsWithoutClassTeacher = (updatedClass?.sections || []).filter(
      (s: any) => !s.classTeacherId && !s.classTeacher,
    );
    expect(sectionsWithoutClassTeacher).toHaveLength(0);

    const subjectsAssigned = (updatedClass?.classSubjects || []).every(
      (cs: any) => Boolean(cs.assignedTeacherId || cs.teacher),
    );
    expect(subjectsAssigned).toBe(true);

    expect(spies.clearTeacherScopeCache.mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});
