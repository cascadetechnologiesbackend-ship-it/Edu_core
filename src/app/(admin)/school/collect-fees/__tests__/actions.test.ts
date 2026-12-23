import { describe, it, expect, vi, beforeEach } from "vitest";
import { searchStudentsAction, processCounterCollection } from "../actions";

const { mockServerTrpcQuery, mockServerTrpcMutation } = vi.hoisted(() => ({
  mockServerTrpcQuery: vi.fn(),
  mockServerTrpcMutation: vi.fn(),
}));

vi.mock("@/lib/serverApiClient", () => ({
  serverTrpcQuery: mockServerTrpcQuery,
  serverTrpcMutation: mockServerTrpcMutation,
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

describe("collect-fees Server Actions (Fastify tRPC Delegation)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("searchStudentsAction delegates to fees.searchStudentsForFees", async () => {
    mockServerTrpcQuery.mockResolvedValue({
      success: true,
      students: [{ id: "stu-1", name: "Arjun Singh", admissionNumber: "ADM-101" }],
      hasMore: false,
    });

    const res = await searchStudentsAction("Arjun", { offset: 0, limit: 20 });
    expect(res.success).toBe(true);
    expect(res.students).toHaveLength(1);
    expect(mockServerTrpcQuery).toHaveBeenCalledWith("fees.searchStudentsForFees", {
      query: "Arjun",
      offset: 0,
      limit: 20,
    });
  });

  it("processCounterCollection fails gracefully on backend errors", async () => {
    mockServerTrpcMutation.mockRejectedValueOnce(new Error("Academic year locked"));

    const res = await processCounterCollection({
      studentId: "stu-1",
      paymentMethod: "CASH",
      items: [{ invoiceId: "inv-1", amountPaid: 1000 }],
    });

    expect(res.success).toBe(false);
    expect(res.message).toContain("Academic year locked");
  });
});
