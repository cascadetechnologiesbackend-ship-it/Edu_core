import { describe, expect, it } from "vitest";
import {
  isExcludedFromBackTrail,
  isRoleRootDashboard,
  popBackTargetFromTrail,
  resolveParentFallbackHref,
} from "../hooks/useSmartBack";

describe("useSmartBack role-aware navigation helpers", () => {
  it("hides Back on each role's actual root dashboard, not sub-pages", () => {
    expect(isRoleRootDashboard("/hr", "HR_MANAGER")).toBe(true);
    expect(isRoleRootDashboard("/hr", "SCHOOL_ADMIN")).toBe(false);
    expect(isRoleRootDashboard("/school/fees-dashboard", "ACCOUNTANT")).toBe(true);
    expect(isRoleRootDashboard("/school/fees-dashboard", "SCHOOL_ADMIN")).toBe(false);
    expect(isRoleRootDashboard("/library", "LIBRARIAN")).toBe(true);
    expect(isRoleRootDashboard("/librarian/dashboard", "LIBRARIAN")).toBe(true);
    expect(isRoleRootDashboard("/transport", "TRANSPORT_MANAGER")).toBe(true);
    expect(isRoleRootDashboard("/transport/dashboard", "TRANSPORT_MANAGER")).toBe(true);
    expect(isRoleRootDashboard("/exams", "EXAM_COORDINATOR")).toBe(true);
    expect(isRoleRootDashboard("/teacher/dashboard", "TEACHER")).toBe(true);
    expect(isRoleRootDashboard("/teacher/homework", "TEACHER")).toBe(false);
    expect(isRoleRootDashboard("/portal", "PARENT")).toBe(true);
    expect(isRoleRootDashboard("/parent/dashboard", "PARENT")).toBe(true);
    expect(isRoleRootDashboard("/student/dashboard", "STUDENT")).toBe(true);
    expect(isRoleRootDashboard("/driver/dashboard", "DRIVER")).toBe(true);
    expect(isRoleRootDashboard("/super-admin/dashboard", "SUPER_ADMIN")).toBe(true);
    expect(isRoleRootDashboard("/dashboard", "SCHOOL_ADMIN")).toBe(true);
  });

  it("resolves deterministic parent fallbacks scoped to pathname and role", () => {
    expect(resolveParentFallbackHref("/academics/classes/cls-1/subjects/sub-1", "SCHOOL_ADMIN")).toBe(
      "/academics/classes/cls-1",
    );
    expect(resolveParentFallbackHref("/academics/classes/cls-1", "SCHOOL_ADMIN")).toBe("/academics");
    expect(resolveParentFallbackHref("/students/stu-1/exit", "SCHOOL_ADMIN")).toBe("/students/stu-1");
    expect(resolveParentFallbackHref("/students/stu-1", "SCHOOL_ADMIN")).toBe("/students");
    expect(resolveParentFallbackHref("/hr/staff/st-1", "HR_MANAGER")).toBe("/hr");
    expect(resolveParentFallbackHref("/school/collect-fees", "ACCOUNTANT")).toBe(
      "/school/fees-dashboard",
    );
    expect(resolveParentFallbackHref("/teacher/homework", "TEACHER")).toBe("/teacher/dashboard");
    expect(resolveParentFallbackHref("/parent/profile", "PARENT")).toBe("/parent/dashboard");
    expect(resolveParentFallbackHref("/student/timetable", "STUDENT")).toBe("/student/dashboard");
    expect(resolveParentFallbackHref("/driver/profile", "DRIVER")).toBe("/driver/dashboard");
    expect(resolveParentFallbackHref("/librarian/profile", "LIBRARIAN")).toBe("/librarian/dashboard");
    expect(resolveParentFallbackHref("/transport-manager/manage", "TRANSPORT_MANAGER")).toBe("/transport/dashboard");
    expect(resolveParentFallbackHref("/super-admin/schools", "SUPER_ADMIN")).toBe(
      "/super-admin/dashboard",
    );
  });

  it("excludes auth and onboarding routes from back trail", () => {
    expect(isExcludedFromBackTrail("/login")).toBe(true);
    expect(isExcludedFromBackTrail("/forgot-password")).toBe(true);
    expect(isExcludedFromBackTrail("/force-password-change")).toBe(true);
    expect(isExcludedFromBackTrail("/auth/callback")).toBe(true);
    expect(isExcludedFromBackTrail("/onboard")).toBe(true);
    expect(isExcludedFromBackTrail("/students")).toBe(false);
  });

  it("pops valid in-app routes cleanly and falls back without looping to /login", () => {
    const res1 = popBackTargetFromTrail(
      ["/dashboard", "/login", "/students", "/students/123"],
      "/students/123",
      "/students",
    );
    expect(res1.target).toBe("/students");
    expect(res1.nextTrail).toEqual(["/dashboard", "/login"]);

    const res2 = popBackTargetFromTrail(
      ["/login", "/students/123"],
      "/students/123",
      "/students",
    );
    expect(res2.target).toBe("/students");
    expect(res2.nextTrail).toEqual([]);
  });
});
