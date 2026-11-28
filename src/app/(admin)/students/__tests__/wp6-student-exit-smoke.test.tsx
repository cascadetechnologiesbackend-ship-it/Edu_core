import { describe, it, expect } from "vitest";
import { canRoleAccessRoute } from "@schoolmitra/validators";
import { verifyTcLookupSchema } from "@schoolmitra/validators";

describe("WP6 Student Exit & Public TC Verification Smoke", () => {
  it("enforces fail-closed RBAC on /students/[id]/exit and blocks non-admin roles", () => {
    expect(canRoleAccessRoute("SCHOOL_ADMIN", "/students/123/exit")).toBe(true);
    expect(canRoleAccessRoute("PRINCIPAL", "/students/123/exit")).toBe(true);
    expect(canRoleAccessRoute("SUPER_ADMIN", "/students/123/exit")).toBe(true);

    expect(canRoleAccessRoute("PARENT", "/students/123/exit")).toBe(false);
    expect(canRoleAccessRoute("STUDENT", "/students/123/exit")).toBe(false);
    expect(canRoleAccessRoute("DRIVER", "/students/123/exit")).toBe(false);
  });

  it("rejects single-field TC lookup to prevent sequential scraping", () => {
    const tcOnly = verifyTcLookupSchema.safeParse({ tcNumber: "TC-2026-0001" });
    expect(tcOnly.success).toBe(false);

    const admOnly = verifyTcLookupSchema.safeParse({ admissionNumber: "ADM-2022-0042" });
    expect(admOnly.success).toBe(false);

    const dualOk = verifyTcLookupSchema.safeParse({
      tcNumber: "TC-2026-0001",
      admissionNumber: "ADM-2022-0042",
    });
    expect(dualOk.success).toBe(true);

    const hashOk = verifyTcLookupSchema.safeParse({
      verificationHash: "abcdef0123456789abcdef0123456789",
    });
    expect(hashOk.success).toBe(true);
  });
});
