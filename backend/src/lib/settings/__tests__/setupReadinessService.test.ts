import { describe, expect, it, vi, beforeEach } from "vitest";

const { mockRequireAuth, mockWithTenant } = vi.hoisted(() => ({
  mockRequireAuth: vi.fn(),
  mockWithTenant: vi.fn(),
}));

vi.mock("../../serverAuth", () => ({
  requireAuth: mockRequireAuth,
}));

vi.mock("@schoolmitra/database/tenant", () => ({
  withTenant: mockWithTenant,
}));

import {
  buildSetupMilestones,
  getEssentialSetupReadinessForActor,
} from "../setupReadinessService";

function emptyRow() {
  return {
    udise_valid: false,
    has_academic_year: false,
    classes_count: 0,
    sections_count: 0,
    first_class_id: null,
    has_attendance_policy: false,
    has_every_period_wing: false,
    has_geofence_pref: false,
    bell_schedule_count: 0,
    leadership_count: 0,
    departments_count: 0,
    designations_count: 0,
    has_teacher: false,
    has_accountant: false,
    has_librarian: false,
    has_transport_manager: false,
    has_driver: false,
    has_exam_coordinator: false,
    class_teacher_assigned_count: 0,
    subject_teacher_assigned_count: 0,
    timetable_count: 0,
    fee_heads_count: 0,
    fee_structures_count: 0,
    bank_accounts_count: 0,
    students_count: 0,
    parents_count: 0,
    student_ids_started_count: 0,
    books_count: 0,
    book_copies_count: 0,
    vehicles_count: 0,
    routes_count: 0,
    route_stops_count: 0,
    exams_count: 0,
  };
}

function completeCoreOnceDailyRow() {
  return {
    ...emptyRow(),
    udise_valid: true,
    has_academic_year: true,
    classes_count: 5,
    sections_count: 5,
    first_class_id: "11111111-1111-4111-8111-111111111111",
    has_attendance_policy: true,
    has_every_period_wing: false,
    has_geofence_pref: false, // Intentionally unset to prove non-trap!
    bell_schedule_count: 0, // Intentionally 0 for ONCE_DAILY school!
    leadership_count: 1,
    departments_count: 3,
    designations_count: 6,
    has_teacher: true,
    has_accountant: true,
    class_teacher_assigned_count: 1,
    subject_teacher_assigned_count: 1,
    timetable_count: 0,
    fee_heads_count: 4,
    fee_structures_count: 2,
    bank_accounts_count: 1,
    students_count: 10,
    parents_count: 10,
    student_ids_started_count: 5,
  };
}

describe("setupReadinessService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports essentialComplete=false on an empty school and points nextStep to UDISE+", () => {
    const res = buildSetupMilestones(emptyRow(), "SCHOOL_ADMIN");
    expect(res.schoolEssentialComplete).toBe(false);
    expect(res.roleSummary.essentialComplete).toBe(false);
    expect(res.roleSummary.nextStep?.id).toBe("school-udise");
    expect(res.roleSummary.nextStep?.ctaTourId).toBe("cta-save-school-udise");
  });

  it("does not trap ONCE_DAILY schools on geofence or bell schedule", () => {
    const res = buildSetupMilestones(completeCoreOnceDailyRow(), "SCHOOL_ADMIN");
    expect(res.schoolEssentialComplete).toBe(true);
    expect(res.roleSummary.essentialComplete).toBe(true);
    expect(res.roleSummary.percent).toBe(100);
    // Optional modules stay non-required for SCHOOL_ADMIN
    const lib = res.milestones.find((m) => m.id === "library-ready");
    expect(lib?.required).toBe(false);
  });

  it("requires bell schedule and timetable when any wing uses EVERY_PERIOD", () => {
    const res = buildSetupMilestones(
      { ...completeCoreOnceDailyRow(), has_every_period_wing: true },
      "SCHOOL_ADMIN",
    );
    expect(res.schoolEssentialComplete).toBe(false);
    expect(res.roleSummary.nextStep?.id).toBe("bell-schedule");
  });

  it("uses dynamic firstClassId deep links for teacher assignments", () => {
    const res = buildSetupMilestones(
      {
        ...emptyRow(),
        first_class_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      },
      "HR_MANAGER",
    );
    const ct = res.milestones.find((m) => m.id === "class-teacher-assigned");
    const st = res.milestones.find((m) => m.id === "subject-teacher-assigned");
    expect(ct?.route).toBe("/academics/classes/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee?tab=sections");
    expect(ct?.ctaTourId).toBe("cta-assign-class-teacher");
    expect(st?.route).toBe("/academics/classes/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee?tab=subjects");
    expect(st?.ctaTourId).toBe("cta-assign-subject-teacher");
  });

  it("filters roleSummary cleanly per role (LIBRARIAN, ACCOUNTANT, TEACHER)", () => {
    const lib = buildSetupMilestones(emptyRow(), "LIBRARIAN");
    expect(lib.roleSummary.totalRequiredCount).toBe(1);
    expect(lib.roleSummary.nextStep?.id).toBe("library-ready");

    const acc = buildSetupMilestones(emptyRow(), "ACCOUNTANT");
    expect(acc.roleSummary.totalRequiredCount).toBe(2);
    expect(acc.roleSummary.nextStep?.id).toBe("fee-matrix-configured");

    const teacher = buildSetupMilestones(emptyRow(), "TEACHER");
    expect(teacher.roleSummary.totalRequiredCount).toBe(0);
    expect(teacher.roleSummary.essentialComplete).toBe(true);
  });

  it("denies PARENT and STUDENT with FORBIDDEN and never leaks tenant counts", async () => {
    mockRequireAuth.mockResolvedValue({
      userId: "u1",
      schoolId: "s1",
      role: "PARENT",
    });
    await expect(getEssentialSetupReadinessForActor()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(mockWithTenant).not.toHaveBeenCalled();

    mockRequireAuth.mockResolvedValue({
      userId: "u2",
      schoolId: "s1",
      role: "STUDENT",
    });
    await expect(getEssentialSetupReadinessForActor()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(mockWithTenant).not.toHaveBeenCalled();
  });
});
