import { describe, it, expect, vi, beforeEach } from "vitest";

const SCHOOL_ID = "11111111-1111-4111-8111-111111111111";
const YEAR_ID = "22222222-2222-4222-8222-222222222222";
const SECTION_A = "33333333-3333-4333-8333-333333333333";
const SECTION_B = "44444444-4444-4444-8444-444444444444";
const TEACHER_1 = "55555555-5555-4555-8555-555555555555";

const mockTx = {
  query: {
    schools: {
      findFirst: vi.fn(),
    },
    sections: {
      findFirst: vi.fn(),
    },
    academicYears: {
      findFirst: vi.fn(),
    },
    classTeacherAssignments: {
      findFirst: vi.fn(),
    },
    timetablePeriods: {
      findFirst: vi.fn(),
    },
  },
  update: vi.fn(),
  insert: vi.fn(),
};

vi.mock("@schoolmitra/database", () => ({
  db: {},
  withTenant: vi.fn(async (_schoolId: string, fn: (tx: any) => Promise<any>) => fn(mockTx)),
}));

vi.mock("../teachingStaffService", () => ({
  invalidateTeachingStaffCache: vi.fn(async () => undefined),
}));

vi.mock("@/lib/teacherEventEngine/scopeResolver", () => ({
  clearTeacherScopeCache: vi.fn(() => undefined),
}));

vi.mock("@/lib/requestContext", () => ({
  getClientRequestContext: vi.fn(() => ({ ipAddress: "127.0.0.1", userAgent: "vitest" })),
}));

import { upsertClassTeacherAssignmentCore } from "../teacherAllocationCore";

describe("BUG-012: upsertClassTeacherAssignmentCore conflict & transfer contract", () => {
  const actor = {
    userId: "99999999-9999-4999-8999-999999999999",
    schoolId: SCHOOL_ID,
    role: "SCHOOL_ADMIN",
    email: "admin@school.test",
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockTx.query.schools.findFirst.mockResolvedValue({ featureFlags: {} });
    mockTx.query.academicYears.findFirst.mockResolvedValue({ id: YEAR_ID });
    mockTx.query.sections.findFirst.mockResolvedValue({
      id: SECTION_B,
      name: "A",
      class: { displayName: "UKG", academicYearId: YEAR_ID },
    });
    mockTx.query.timetablePeriods.findFirst.mockResolvedValue(null);
    mockTx.update.mockReturnValue({
      set: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
    });
    mockTx.insert.mockReturnValue({
      values: vi.fn(() => ({
        returning: vi.fn(async () => [{ id: "new-assignment-id" }]),
      })),
    });
  });

  it("returns structured conflict (not throwing 500) when teacher is already Primary Class Teacher elsewhere", async () => {
    mockTx.query.classTeacherAssignments.findFirst.mockResolvedValue({
      id: "existing-cta-1",
      sectionId: SECTION_A,
      teacherId: TEACHER_1,
      role: "PRIMARY",
      isActive: true,
      section: { name: "A", class: { displayName: "Class 1" } },
    });

    const res = await upsertClassTeacherAssignmentCore(actor, {
      sectionId: SECTION_B,
      teacherId: TEACHER_1,
      forceTransfer: false,
      checkSectionConflict: true,
    });

    expect(res.success).toBe(false);
    expect(res.conflict).toBeDefined();
    expect(res.conflict?.type).toBe("teacher_already_assigned");
    expect(res.conflict?.existingSectionId).toBe(SECTION_A);
    expect(res.conflict?.existingClassName).toBe("Class 1");
    expect(res.conflict?.message).toContain("Class 1 Section A");
  });

  it("returns structured conflict on PostgreSQL 23505 unique constraint violation", async () => {
    mockTx.query.classTeacherAssignments.findFirst.mockResolvedValue(null);
    mockTx.insert.mockImplementationOnce(() => {
      throw Object.assign(new Error("duplicate key value violates unique constraint"), {
        code: "23505",
      });
    });

    const res = await upsertClassTeacherAssignmentCore(actor, {
      sectionId: SECTION_B,
      teacherId: TEACHER_1,
      forceTransfer: false,
    });

    expect(res.success).toBe(false);
    expect(res.conflict).toBeDefined();
    expect(res.conflict?.type).toBe("teacher_already_assigned");
  });

  it("executes atomic transfer when forceTransfer is true", async () => {
    // 1st call: prior teacher assignment on SECTION_A; 2nd call: currentActive on SECTION_B
    mockTx.query.classTeacherAssignments.findFirst
      .mockResolvedValueOnce({
        id: "prior-cta-1",
        sectionId: SECTION_A,
        teacherId: TEACHER_1,
        role: "PRIMARY",
        isActive: true,
      })
      .mockResolvedValueOnce(null);

    const res = await upsertClassTeacherAssignmentCore(actor, {
      sectionId: SECTION_B,
      teacherId: TEACHER_1,
      forceTransfer: true,
    });

    expect(res.success).toBe(true);
    expect(res.assignmentId).toBe("new-assignment-id");
    expect(mockTx.update).toHaveBeenCalled();
  });
});
