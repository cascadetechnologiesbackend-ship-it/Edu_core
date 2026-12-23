import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  syncGatewayOrderStatus,
  reconcileOnlinePayment,
} from "../online-payments/actions";
import { processFeeRefund } from "../refunds/actions";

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

describe("Online Reconciliation & Refund Action Wrappers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("syncGatewayOrderStatus delegates to fees.syncGatewayOrderStatus", async () => {
    mockServerTrpcMutation.mockResolvedValue({
      success: true,
      status: "PAID",
      message: "Synced payment #pay_sync_001",
    });

    const result = await syncGatewayOrderStatus("log-sync-1");
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.status).toBe("PAID");
    }
    expect(mockServerTrpcMutation).toHaveBeenCalledWith("fees.syncGatewayOrderStatus", {
      logId: "log-sync-1",
    });
  });

  it("reconcileOnlinePayment returns failure payload safely when backend rejects", async () => {
    mockServerTrpcMutation.mockRejectedValue(new Error("Payment already reconciled"));

    const result = await reconcileOnlinePayment("log-settled-1");
    expect(result.success).toBe(false);
    expect(result.message).toContain("already reconciled");
  });

  it("processFeeRefund forwards bankAccountId cleanly", async () => {
    mockServerTrpcMutation.mockResolvedValue({
      success: true,
      message: "Refund processed (rfnd_rzp_777)",
    });

    const result = await processFeeRefund("rfnd-erp-1", "bank-1");
    expect(result.success).toBe(true);
    expect(result.message).toContain("rfnd_rzp_777");
    expect(mockServerTrpcMutation).toHaveBeenCalledWith("fees.processFeeRefund", {
      refundId: "rfnd-erp-1",
      bankAccountId: "bank-1",
    });
  });
});
