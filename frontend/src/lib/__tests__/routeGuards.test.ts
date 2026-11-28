import { describe, it, expect } from "vitest";
import {
  canRoleAccessRoute,
  assertRouteAccess,
  ROLE_MODULE_ACCESS_MATRIX,
  FULL_STUDENT_PROFILE_ALLOWED_ROLES,
} from "../routeGuards";
import { ROLE_MODULE_ACCESS_MATRIX as BACKEND_ROLE_MATRIX } from "../../../../backend/src/lib/routeGuards";
import { ROLE_CONFIGS, type UserRole } from "@schoolmitra/validators";

describe("GAP-2 Route Guards: /profile Isolation & Fail-Closed Access", () => {
  const ALL_ROLES: UserRole[] = [
    "ACCOUNTANT",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
    "HR_MANAGER",
    "LIBRARIAN",
    "TRANSPORT_MANAGER",
    "TEACHER",
    "SCHOOL_ADMIN",
    "SUPER_ADMIN",
    "PARENT",
    "STUDENT",
    "DRIVER",
  ];

  it("grants direct-URL access to /profile for every ERP role", () => {
    ALL_ROLES.forEach((role) => {
      expect(canRoleAccessRoute(role, "/profile")).toBe(true);
      expect(canRoleAccessRoute(role, "/profile/edit")).toBe(true);
      expect(canRoleAccessRoute(role, "/profile?tab=security")).toBe(true);
    });
  });

  it("verifies ROLE_MODULE_ACCESS_MATRIX explicitly defines /profile for all roles", () => {
    ALL_ROLES.forEach((role) => {
      const routes = ROLE_MODULE_ACCESS_MATRIX[role];
      expect(routes).toBeDefined();
      expect(routes).toContain("/profile");
    });
  });

  it("enforces fail-closed semantics for unauthenticated or invalid roles trying to access /profile", () => {
    expect(canRoleAccessRoute(null, "/profile")).toBe(false);
    expect(canRoleAccessRoute(undefined, "/profile")).toBe(false);
    expect(canRoleAccessRoute("", "/profile")).toBe(false);
    expect(canRoleAccessRoute("GUEST", "/profile")).toBe(false);
    expect(canRoleAccessRoute("MALICIOUS_ROLE", "/profile")).toBe(false);
  });

  it("assertRouteAccess allows /profile for valid role and rejects invalid role", () => {
    const allowedResult = assertRouteAccess("TEACHER", "/profile", { id: "usr_teacher_1" });
    expect(allowedResult.allowed).toBe(true);
    expect(allowedResult.redirectUrl).toBeUndefined();

    const deniedResult = assertRouteAccess(null, "/profile");
    expect(deniedResult.allowed).toBe(false);
    expect(deniedResult.redirectUrl).toBe("/login");
  });

  it("preserves student full profile (/students/[id]) protection against unauthorized roles", () => {
    const allowed = FULL_STUDENT_PROFILE_ALLOWED_ROLES;
    allowed.forEach((role) => {
      expect(canRoleAccessRoute(role, "/students/stu-101")).toBe(true);
    });

    const forbidden: UserRole[] = ["ACCOUNTANT", "HR_MANAGER", "LIBRARIAN", "TRANSPORT_MANAGER", "PARENT", "STUDENT", "DRIVER"];
    forbidden.forEach((role) => {
      expect(canRoleAccessRoute(role, "/students/stu-101")).toBe(false);
    });
  });

  it("grants school-setup access to PRINCIPAL, SCHOOL_ADMIN, and SUPER_ADMIN", () => {
    expect(canRoleAccessRoute("PRINCIPAL", "/settings/school-setup")).toBe(true);
    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/settings/school-setup")).toBe(true);
    expect(canRoleAccessRoute("SUPER_ADMIN", "/settings/school-setup")).toBe(true);
    expect(canRoleAccessRoute("ACCOUNTANT", "/settings/school-setup")).toBe(false);
    expect(canRoleAccessRoute("TEACHER", "/settings/school-setup")).toBe(false);
  });

  it("derives ROLE_MODULE_ACCESS_MATRIX from single-source ROLE_CONFIGS with zero drift", () => {
    expect(ROLE_MODULE_ACCESS_MATRIX).toBe(BACKEND_ROLE_MATRIX);

    for (const role of ALL_ROLES) {
      const config = ROLE_CONFIGS[role];
      expect(config).toBeDefined();

      // Every navItem href in ROLE_CONFIGS must be permitted by ROLE_MODULE_ACCESS_MATRIX
      for (const item of config.navItems) {
        const basePath = item.href.split("?")[0]!;
        expect(
          canRoleAccessRoute(role, basePath),
          `Drift detected: ${role} navItem "${item.href}" is denied by routeGuards`,
        ).toBe(true);
      }

      // Default dashboard must always be permitted
      expect(canRoleAccessRoute(role, config.defaultDashboard)).toBe(true);
    }
  });

  it("enforces WP1 /school/rooms route permissions (staff read, parent/student/driver/teacher excluded from admin route)", () => {
    const allowedStaff: UserRole[] = [
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "ACCOUNTANT",
      "HR_MANAGER",
      "LIBRARIAN",
      "TRANSPORT_MANAGER",
    ];
    for (const role of allowedStaff) {
      expect(canRoleAccessRoute(role, "/school/rooms")).toBe(true);
    }

    const deniedRoles: UserRole[] = ["TEACHER", "PARENT", "STUDENT", "DRIVER"];
    for (const role of deniedRoles) {
      expect(canRoleAccessRoute(role, "/school/rooms")).toBe(false);
    }
  });

  it("enforces WP2 /students/id-issuance and /principal/id-issuance RBAC route access", () => {
    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/students/id-issuance")).toBe(true);
    expect(canRoleAccessRoute("PRINCIPAL", "/students/id-issuance")).toBe(true);
    expect(canRoleAccessRoute("SUPER_ADMIN", "/students/id-issuance")).toBe(true);
    expect(canRoleAccessRoute("ACCOUNTANT", "/students/id-issuance")).toBe(false);
    expect(canRoleAccessRoute("PARENT", "/students/id-issuance")).toBe(false);

    expect(canRoleAccessRoute("PRINCIPAL", "/principal/id-issuance")).toBe(true);
    expect(canRoleAccessRoute("SUPER_ADMIN", "/principal/id-issuance")).toBe(true);
    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/principal/id-issuance")).toBe(false);
    expect(canRoleAccessRoute("TEACHER", "/principal/id-issuance")).toBe(false);
  });

  it("enforces WP4 EXAM_COORDINATOR routes and TEACHER Amendment 2 /teacher/exam-seating separation", () => {
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/exams/dashboard")).toBe(true);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/exams/schedule")).toBe(true);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/exams/admit-cards")).toBe(true);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/school/rooms")).toBe(true);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/principal/id-issuance")).toBe(false);
    expect(canRoleAccessRoute("EXAM_COORDINATOR", "/students/stu-101")).toBe(false);

    // Amendment 2 preserved: TEACHER stays blocked from /exams/* and reads seating at /teacher/exam-seating
    expect(canRoleAccessRoute("TEACHER", "/exams/dashboard")).toBe(false);
    expect(canRoleAccessRoute("TEACHER", "/exams/123/seating")).toBe(false);
    expect(canRoleAccessRoute("TEACHER", "/teacher/exam-seating")).toBe(true);
  });

  it("enforces WP5 /admissions/mid-year/new and /admissions/[id]/tc-verification RBAC fail-closed access", () => {
    const allowedRoles: UserRole[] = ["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"];
    for (const role of allowedRoles) {
      expect(canRoleAccessRoute(role, "/admissions/mid-year/new")).toBe(true);
      expect(
        canRoleAccessRoute(role, "/admissions/app-123/tc-verification"),
      ).toBe(true);
    }

    const deniedRoles: UserRole[] = ["TEACHER", "PARENT", "STUDENT"];
    for (const role of deniedRoles) {
      expect(canRoleAccessRoute(role, "/admissions/mid-year/new")).toBe(false);
      expect(
        canRoleAccessRoute(role, "/admissions/app-123/tc-verification"),
      ).toBe(false);
    }
  });
});
