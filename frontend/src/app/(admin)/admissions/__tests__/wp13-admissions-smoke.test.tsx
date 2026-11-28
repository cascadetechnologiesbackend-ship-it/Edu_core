import { describe, it, expect } from "vitest";
import { canRoleAccessRoute } from "@/lib/routeGuards";

describe("WP13 Admissions Entrance & RTE Compliance RBAC Smoke", () => {
  it("grants /admissions/entrance and /admissions/rte-compliance to governance roles only", () => {
    for (const role of ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const) {
      expect(canRoleAccessRoute(role, "/admissions/entrance")).toBe(true);
      expect(canRoleAccessRoute(role, "/admissions/rte-compliance")).toBe(true);
    }

    for (const denied of ["TEACHER", "STUDENT", "PARENT", "ACCOUNTANT", "DRIVER"] as const) {
      expect(canRoleAccessRoute(denied, "/admissions/entrance")).toBe(false);
      expect(canRoleAccessRoute(denied, "/admissions/rte-compliance")).toBe(false);
    }
  });
});
