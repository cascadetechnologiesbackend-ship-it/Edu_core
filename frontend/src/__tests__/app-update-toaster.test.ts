import { describe, it, expect } from "vitest";
import {
  resolveActiveAppSurface,
  isUpdateRelevantForApp,
} from "@/components/pwa/AppUpdateToaster";

describe("AppUpdateToaster role-targeting logic", () => {
  it("resolves active app surface from pathname before falling back to session role", () => {
    expect(resolveActiveAppSurface("/teacher/dashboard", "SCHOOL_ADMIN")).toBe("TEACHER");
    expect(resolveActiveAppSurface("/parent/feed", "PARENT")).toBe("PARENT");
    expect(resolveActiveAppSurface("/student/homework", "STUDENT")).toBe("STUDENT");
    expect(resolveActiveAppSurface("/driver/route", "DRIVER")).toBe("DRIVER");
    expect(resolveActiveAppSurface("/super-admin/tenants", "SUPER_ADMIN")).toBe("SUPER_ADMIN");
    expect(resolveActiveAppSurface("/dashboard", "SCHOOL_ADMIN")).toBe("SCHOOL_ADMIN");
    expect(resolveActiveAppSurface("/unknown", null)).toBeNull();
  });

  it("shows update to all authenticated apps when targetRoles includes ALL", () => {
    expect(isUpdateRelevantForApp("TEACHER", "TEACHER", ["ALL"])).toBe(true);
    expect(isUpdateRelevantForApp("SCHOOL_ADMIN", "SCHOOL_ADMIN", ["ALL"])).toBe(true);
    expect(isUpdateRelevantForApp(null, null, ["ALL"])).toBe(false);
  });

  it("shows update only to matching role or app surface", () => {
    expect(isUpdateRelevantForApp("TEACHER", "TEACHER", ["TEACHER"])).toBe(true);
    expect(isUpdateRelevantForApp("PARENT", "PARENT", ["TEACHER"])).toBe(false);
    expect(isUpdateRelevantForApp("STUDENT", "STUDENT", ["TEACHER", "SCHOOL_ADMIN"])).toBe(false);
    expect(isUpdateRelevantForApp("SCHOOL_ADMIN", "TEACHER", ["TEACHER"])).toBe(true);
    expect(isUpdateRelevantForApp("SCHOOL_ADMIN", "SCHOOL_ADMIN", ["SCHOOL_ADMIN"])).toBe(true);
  });
});
