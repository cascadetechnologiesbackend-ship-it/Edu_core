import { describe, it, expect, vi, beforeEach } from "vitest";
import { assertRouteAccess } from "@/lib/routeGuards";

const { mockRequireAuth, mockRequireSchool } = vi.hoisted(() => ({
  mockRequireAuth: vi.fn(),
  mockRequireSchool: vi.fn().mockResolvedValue({ id: "sch-1", name: "Test School" }),
}));

vi.mock("@/lib/serverAuth", () => ({
  requireAuth: mockRequireAuth,
  requireSchool: mockRequireSchool,
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@schoolmitra/backend/lib/feeHardeningService", () => ({
  getLateFeePolicy: vi.fn(),
  updateLateFeePolicy: vi.fn().mockResolvedValue(undefined),
  createInstallmentPlan: vi.fn().mockResolvedValue({ id: "plan-1", status: "ACTIVE", requiresPrincipalApproval: false }),
  decideInstallmentPlan: vi.fn().mockResolvedValue({ id: "plan-1", status: "ACTIVE" }),
  requestFeeConcession: vi.fn().mockResolvedValue({ id: "conc-1", approvalStatus: "PENDING_APPROVAL" }),
  decideFeeConcession: vi.fn().mockResolvedValue({ id: "conc-1", approvalStatus: "APPROVED" }),
}));

vi.mock("@schoolmitra/backend/workers/feeReminderWorker", () => ({
  processSchoolFeeReminders: vi.fn().mockResolvedValue({ sent: 1, skipped: 0 }),
}));

import { decideInstallmentPlanAction } from "../installment-plans/actions";
import { decideConcessionAction } from "../concession-approvals/actions";

describe("WP9 Fee Hardening RBAC & Principal Approval Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows ACCOUNTANT, PRINCIPAL, SCHOOL_ADMIN, SUPER_ADMIN on all 4 WP9 routes and blocks TEACHER/PARENT/STUDENT", () => {
    const wp9Routes = [
      "/school/fees-late-policy",
      "/school/installment-plans",
      "/school/concession-approvals",
      "/school/defaulter-list",
    ];

    const actor = { id: "u-1", email: "user@school.test" };
    for (const route of wp9Routes) {
      expect(assertRouteAccess("ACCOUNTANT", route, actor).allowed).toBe(true);
      expect(assertRouteAccess("PRINCIPAL", route, actor).allowed).toBe(true);
      expect(assertRouteAccess("SCHOOL_ADMIN", route, actor).allowed).toBe(true);
      expect(assertRouteAccess("SUPER_ADMIN", route, actor).allowed).toBe(true);

      expect(assertRouteAccess("TEACHER", route, actor).allowed).toBe(false);
      expect(assertRouteAccess("PARENT", route, actor).allowed).toBe(false);
      expect(assertRouteAccess("STUDENT", route, actor).allowed).toBe(false);
    }
  });

  it("fails closed on decideInstallmentPlanAction for non-PRINCIPAL roles", async () => {
    mockRequireAuth.mockRejectedValueOnce(new Error("Forbidden: role ACCOUNTANT not permitted"));
    const res = await decideInstallmentPlanAction({
      planId: "11111111-1111-1111-1111-111111111111",
      decision: "APPROVE",
    });
    expect(res.success).toBe(false);
  });

  it("fails closed on decideConcessionAction for non-PRINCIPAL roles", async () => {
    mockRequireAuth.mockRejectedValueOnce(new Error("Forbidden: role ACCOUNTANT not permitted"));
    const res = await decideConcessionAction({
      concessionId: "11111111-1111-1111-1111-111111111111",
      decision: "APPROVED",
    });
    expect(res.success).toBe(false);
  });
});
