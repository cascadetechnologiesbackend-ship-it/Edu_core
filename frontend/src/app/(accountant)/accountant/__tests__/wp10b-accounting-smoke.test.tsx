import { describe, it, expect, vi } from "vitest";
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

vi.mock("@schoolmitra/backend/lib/yearEndClosingService", () => ({
  executeYearEndClosing: vi.fn(),
}));

import {
  approveVoucherAction,
  executeYearEndClosingAction,
} from "@/components/accounting/actions";

describe("WP10b Accountant Portal RBAC & Fail-Closed Guards", () => {
  it("enforces deny-before-allow for ACCOUNTANT on approvals and year-end closing", () => {
    const actor = { id: "u-acc", email: "acc@school.test" };

    // Allowed accountant routes
    expect(assertRouteAccess("ACCOUNTANT", "/accountant/vouchers", actor).allowed).toBe(true);
    expect(assertRouteAccess("ACCOUNTANT", "/accountant/day-book", actor).allowed).toBe(true);
    expect(assertRouteAccess("ACCOUNTANT", "/accountant/sub-ledgers", actor).allowed).toBe(true);
    expect(assertRouteAccess("ACCOUNTANT", "/accountant/bank-reconciliation", actor).allowed).toBe(true);
    expect(assertRouteAccess("ACCOUNTANT", "/accountant/reports", actor).allowed).toBe(true);
    expect(assertRouteAccess("ACCOUNTANT", "/accountant/audit", actor).allowed).toBe(true);

    // Explicitly denied for ACCOUNTANT
    expect(assertRouteAccess("ACCOUNTANT", "/accountant/vouchers/approvals", actor).allowed).toBe(false);
    expect(assertRouteAccess("ACCOUNTANT", "/accountant/year-end-closing", actor).allowed).toBe(false);
    expect(assertRouteAccess("ACCOUNTANT", "/school/accounting/vouchers/approvals", actor).allowed).toBe(false);
    expect(assertRouteAccess("ACCOUNTANT", "/school/accounting/year-end-closing", actor).allowed).toBe(false);

    // PRINCIPAL allowed on approvals and closing
    expect(assertRouteAccess("PRINCIPAL", "/accountant/vouchers/approvals", actor).allowed).toBe(true);
    expect(assertRouteAccess("PRINCIPAL", "/accountant/year-end-closing", actor).allowed).toBe(true);

    // TEACHER/PARENT/STUDENT blocked
    expect(assertRouteAccess("TEACHER", "/accountant/vouchers", actor).allowed).toBe(false);
    expect(assertRouteAccess("PARENT", "/accountant/reports", actor).allowed).toBe(false);
    expect(assertRouteAccess("STUDENT", "/school/accounting/vouchers", actor).allowed).toBe(false);
  });

  it("fails closed on approveVoucherAction and executeYearEndClosingAction for ACCOUNTANT", async () => {
    mockRequireAuth.mockRejectedValueOnce(new Error("Forbidden"));
    const res1 = await approveVoucherAction("11111111-1111-1111-1111-111111111111");
    expect(res1.success).toBe(false);

    mockRequireAuth.mockRejectedValueOnce(new Error("Forbidden"));
    const res2 = await executeYearEndClosingAction({
      fiscalPeriodId: "11111111-1111-1111-1111-111111111111",
      nextPeriodStart: "2027-04-01",
      nextPeriodEnd: "2028-03-31",
    });
    expect(res2.success).toBe(false);
  });
});
