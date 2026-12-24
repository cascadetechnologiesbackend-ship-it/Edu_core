import { describe, it, expect, vi, beforeEach } from "vitest";
import { assertRouteAccess } from "@/lib/routeGuards";

const { mockServerTrpcMutation } = vi.hoisted(() => ({
  mockServerTrpcMutation: vi.fn(),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/serverApiClient", () => ({
  serverTrpcMutation: mockServerTrpcMutation,
  serverTrpcQuery: vi.fn(),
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
    mockServerTrpcMutation.mockRejectedValueOnce(new Error("Forbidden: role ACCOUNTANT not permitted"));
    const res = await decideInstallmentPlanAction({
      planId: "11111111-1111-1111-1111-111111111111",
      decision: "APPROVE",
    });
    expect(res.success).toBe(false);
  });

  it("fails closed on decideConcessionAction for non-PRINCIPAL roles", async () => {
    mockServerTrpcMutation.mockRejectedValueOnce(new Error("Forbidden: role ACCOUNTANT not permitted"));
    const res = await decideConcessionAction({
      concessionId: "11111111-1111-1111-1111-111111111111",
      decision: "APPROVED",
    });
    expect(res.success).toBe(false);
  });
});
