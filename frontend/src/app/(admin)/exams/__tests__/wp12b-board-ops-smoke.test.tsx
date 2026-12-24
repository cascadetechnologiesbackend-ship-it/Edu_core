import { describe, it, expect } from "vitest";
import { canRoleAccessRoute, ROLE_MODULE_ACCESS_MATRIX } from "@/lib/routeGuards";

describe("WP12b Board Registration, Result Import & Report Card Templates Smoke", () => {
  it("grants /exams/registration, /exams/results-import, and /settings/report-cards to authorized governance roles only", () => {
    for (const role of ["PRINCIPAL", "SCHOOL_ADMIN", "SUPER_ADMIN"] as const) {
      expect(canRoleAccessRoute(role, "/exams/registration")).toBe(true);
      expect(canRoleAccessRoute(role, "/exams/results-import")).toBe(true);
      expect(canRoleAccessRoute(role, "/settings/report-cards")).toBe(true);
    }

    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/exams/registration")).toBe(true);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/exams/results-import")).toBe(true);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/settings/report-cards")).toBe(false);

    for (const denied of ["TEACHER", "STUDENT", "PARENT", "ACCOUNTANT", "DRIVER"] as const) {
      expect(canRoleAccessRoute(denied, "/exams/registration")).toBe(false);
      expect(canRoleAccessRoute(denied, "/exams/results-import")).toBe(false);
      expect(canRoleAccessRoute(denied, "/settings/report-cards")).toBe(false);
    }
  });

  it("keeps /exams and /settings/report-cards enabled for governance roles in route matrix", () => {
    expect(ROLE_MODULE_ACCESS_MATRIX.PRINCIPAL).toContain("/exams");
    expect(ROLE_MODULE_ACCESS_MATRIX.PRINCIPAL).toContain("/settings/report-cards");
    expect(ROLE_MODULE_ACCESS_MATRIX.SCHOOL_ADMIN).toContain("/settings/report-cards");
    expect(ROLE_MODULE_ACCESS_MATRIX.SUPER_ADMIN).toContain("/settings/report-cards");
  });
});
