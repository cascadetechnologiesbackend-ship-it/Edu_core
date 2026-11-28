import { describe, it, expect } from "vitest";
import { canRoleAccessRoute } from "@/lib/routeGuards";
import { ROLE_MODULE_ACCESS_MATRIX as BACKEND_ROLE_MATRIX } from "../../../../../../backend/src/lib/routeGuards";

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

  it("keeps /exams and /settings/report-cards synchronized in backend route matrix", () => {
    expect(BACKEND_ROLE_MATRIX.PRINCIPAL).toContain("/exams");
    expect(BACKEND_ROLE_MATRIX.PRINCIPAL).toContain("/settings/report-cards");
    expect(BACKEND_ROLE_MATRIX.SCHOOL_ADMIN).toContain("/settings/report-cards");
    expect(BACKEND_ROLE_MATRIX.SUPER_ADMIN).toContain("/settings/report-cards");
  });
});
