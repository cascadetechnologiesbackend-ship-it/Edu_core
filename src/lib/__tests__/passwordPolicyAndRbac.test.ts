import { describe, it, expect } from "vitest";
import {
  evaluatePasswordStrength,
  loginSchema,
  strongPasswordSchema,
} from "@schoolmitra/validators";
import { canRoleAccessRoute } from "@schoolmitra/validators/routeAccess";

describe("Unified Strong Password Policy & RBAC Route Alignment", () => {
  it("enforces 10+ chars, upper, lower, digit, and special character on strongPasswordSchema", () => {
    expect(strongPasswordSchema.safeParse("short").success).toBe(false);
    expect(strongPasswordSchema.safeParse("alllowercase1!").success).toBe(false);
    expect(strongPasswordSchema.safeParse("ALLUPPERCASE1!").success).toBe(false);
    expect(strongPasswordSchema.safeParse("NoNumberHere!").success).toBe(false);
    expect(strongPasswordSchema.safeParse("NoSpecial123").success).toBe(false);
    expect(strongPasswordSchema.safeParse("Short1!a").success).toBe(false);

    expect(strongPasswordSchema.safeParse("School@2026!").success).toBe(true);
    const strength = evaluatePasswordStrength("School@2026!");
    expect(strength.isValid).toBe(true);
    expect(strength.score).toBe(4);
    expect(strength.label).toBe("Strong");
  });

  it("keeps loginSchema permissive for legacy and temporary passwords", () => {
    expect(
      loginSchema.safeParse({ email: "user@school.edu", password: "Role@1234" })
        .success,
    ).toBe(true);
    expect(
      loginSchema.safeParse({ email: "user@school.edu", password: "legacy" })
        .success,
    ).toBe(true);
    expect(
      loginSchema.safeParse({ email: "user@school.edu", password: "" }).success,
    ).toBe(false);
  });

  it("enforces corrected RBAC route access across all roles", () => {
    // PRINCIPAL cannot collect fees, but retains read-only dues/reports
    expect(canRoleAccessRoute("PRINCIPAL", "/school/collect-fees")).toBe(false);
    expect(canRoleAccessRoute("PRINCIPAL", "/fees/collect")).toBe(false);
    expect(canRoleAccessRoute("PRINCIPAL", "/school/due-fees")).toBe(true);

    // STUDENT cannot access parent dashboard
    expect(canRoleAccessRoute("STUDENT", "/parent/dashboard")).toBe(false);

    // PARENT can access linked student read-only views
    expect(canRoleAccessRoute("PARENT", "/student/homework")).toBe(true);
    expect(canRoleAccessRoute("PARENT", "/student/timetable")).toBe(true);
    expect(canRoleAccessRoute("PARENT", "/student/marks")).toBe(true);
    expect(canRoleAccessRoute("PARENT", "/student/syllabus")).toBe(true);
    expect(canRoleAccessRoute("PARENT", "/student/notices")).toBe(true);

    // TRANSPORT_MANAGER can access /driver
    expect(canRoleAccessRoute("TRANSPORT_MANAGER", "/driver")).toBe(true);

    // Dead routes removed from SCHOOL_ADMIN (SUPER_ADMIN has platform wildcard access)
    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/analytics")).toBe(false);
    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/hostel")).toBe(false);
    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/inventory")).toBe(false);
  });
});
