import { describe, it, expect, vi, beforeEach } from "vitest";
import { canRoleAccessRoute } from "@schoolmitra/validators";
import { processCounterCollection } from "../collect-fees/actions";

const { mockServerTrpcMutation } = vi.hoisted(() => ({
  mockServerTrpcMutation: vi.fn(),
}));

vi.mock("@/lib/serverApiClient", () => ({
  serverTrpcQuery: vi.fn(),
  serverTrpcMutation: mockServerTrpcMutation,
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

describe("Collect-Fees Route RBAC & Fastify Action Delegation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("permits SCHOOL_ADMIN, ACCOUNTANT, and PRINCIPAL to access deep-linked /school/collect-fees and /fees/collect routes", () => {
    for (const role of ["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT", "PRINCIPAL"]) {
      expect(canRoleAccessRoute(role, "/school/collect-fees?studentId=stu-1&invoiceId=inv-1")).toBe(true);
      expect(canRoleAccessRoute(role, "/fees/collect?studentId=stu-1")).toBe(true);
    }
    expect(canRoleAccessRoute("TEACHER", "/school/collect-fees?studentId=stu-1")).toBe(false);
    expect(canRoleAccessRoute("PARENT", "/school/collect-fees?studentId=stu-1")).toBe(false);
  });

  it("forwards counter collection payload cleanly to Fastify fees.processCounterCollection", async () => {
    mockServerTrpcMutation.mockResolvedValue({
      success: true,
      receiptNumber: "REC-2026-0001",
      items: [{ feeHeadName: "Carried Forward Balance" }],
    });

    const res = await processCounterCollection({
      studentId: "stu-1",
      paymentMethod: "CASH",
      bankAccountId: null,
      items: [
        {
          invoiceId: "inv-cf-1",
          amountPaid: 4600,
          discountAdjustment: 500,
          lateFeeAdjustment: 100,
        },
      ],
    });

    expect(res.success).toBe(true);
    if (res.success) {
      expect(res.items?.[0]?.feeHeadName).toBe("Carried Forward Balance");
    }
    expect(mockServerTrpcMutation).toHaveBeenCalledWith(
      "fees.processCounterCollection",
      expect.objectContaining({ studentId: "stu-1", paymentMethod: "CASH" }),
    );
  });
});
