import { describe, it, expect } from "vitest";
import { canRoleAccessRoute } from "@/lib/routeGuards";

describe("WP12c Curriculum, Streams & WP12b Exam Registration RBAC Smoke", () => {
  it("grants /academics/curriculum and /academics/streams to authorized governance roles only", () => {
    for (const role of ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const) {
      expect(canRoleAccessRoute(role, "/academics/curriculum")).toBe(true);
      expect(canRoleAccessRoute(role, "/academics/streams")).toBe(true);
    }

    for (const denied of ["TEACHER", "STUDENT", "PARENT", "ACCOUNTANT", "DRIVER"] as const) {
      expect(canRoleAccessRoute(denied, "/academics/curriculum")).toBe(false);
      expect(canRoleAccessRoute(denied, "/academics/streams")).toBe(false);
    }
  });

  it("verifies EXAM_COORDINATOR retains /exams/registration and /exams/results-import access", () => {
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/exams/registration")).toBe(true);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/exams/results-import")).toBe(true);
  });
});
