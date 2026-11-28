import { describe, it, expect } from "vitest";
import {
  canRoleAccessRoute,
  principalExamDecisionSchema,
} from "@schoolmitra/validators";

describe("WP8 Exam Timetable Generator & Principal Approval Smoke", () => {
  it("enforces fail-closed RBAC across Principal approvals, Admin schedule, and Teacher exclusions", () => {
    expect(canRoleAccessRoute("PRINCIPAL", "/principal/exam-approvals")).toBe(true);
    expect(canRoleAccessRoute("SUPER_ADMIN", "/principal/exam-approvals")).toBe(true);

    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/principal/exam-approvals")).toBe(false);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/principal/exam-approvals")).toBe(false);
    expect(canRoleAccessRoute("TEACHER", "/principal/exam-approvals")).toBe(false);
    expect(canRoleAccessRoute("TEACHER", "/exams/schedule/datesheet/123")).toBe(false);
    expect(canRoleAccessRoute("TEACHER", "/exams/123/schedule")).toBe(false);

    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/exams/schedule/datesheet/123")).toBe(true);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/exams/schedule/datesheet/123")).toBe(true);
  });

  it("requires rejectionReason >= 5 chars when rejecting", () => {
    const bad = principalExamDecisionSchema.safeParse({
      examId: "00000000-0000-4000-8000-000000000001",
      action: "REJECT",
      rejectionReason: "no",
    });
    expect(bad.success).toBe(false);

    const good = principalExamDecisionSchema.safeParse({
      examId: "00000000-0000-4000-8000-000000000001",
      action: "REJECT",
      rejectionReason: "Overlap with practical window",
    });
    expect(good.success).toBe(true);
  });
});
