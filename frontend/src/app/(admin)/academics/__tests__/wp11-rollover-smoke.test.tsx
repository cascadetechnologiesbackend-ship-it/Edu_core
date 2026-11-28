import { describe, it, expect } from "vitest";
import { canRoleAccessRoute } from "@/lib/routeGuards";

describe("WP11 Academic Year Rollover & Approval RBAC Smoke", () => {
  it("grants /academics/rollover to SCHOOL_ADMIN, PRINCIPAL, SUPER_ADMIN and blocks TEACHER/STUDENT/PARENT", () => {
    for (const role of ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const) {
      expect(canRoleAccessRoute(role, "/academics/rollover")).toBe(true);
    }

    for (const denied of ["TEACHER", "STUDENT", "PARENT", "ACCOUNTANT", "DRIVER"] as const) {
      expect(canRoleAccessRoute(denied, "/academics/rollover")).toBe(false);
    }
  });

  it("restricts /principal/rollover-approvals strictly to PRINCIPAL and SUPER_ADMIN", () => {
    expect(canRoleAccessRoute("PRINCIPAL", "/principal/rollover-approvals")).toBe(true);
    expect(canRoleAccessRoute("SUPER_ADMIN", "/principal/rollover-approvals")).toBe(true);

    for (const denied of [
      "SCHOOL_ADMIN",
      "TEACHER",
      "ACCOUNTANT",
      "EXAM_COORDINATOR",
      "STUDENT",
      "PARENT",
    ] as const) {
      expect(canRoleAccessRoute(denied, "/principal/rollover-approvals")).toBe(false);
    }
  });
});
