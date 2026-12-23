import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST as verifyPost } from "../verify/route";
import { POST as webhookPost } from "../../webhooks/razorpay/route";

const { mockProxy } = vi.hoisted(() => ({
  mockProxy: vi.fn(),
}));

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: mockProxy,
}));

describe("Razorpay Proxy Forwarding (Verify & Raw Webhook)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards /api/razorpay/verify and /api/webhooks/razorpay untouched via proxyBackendRequest", async () => {
    mockProxy.mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const verifyReq = new Request("http://localhost:3002/api/razorpay/verify", {
      method: "POST",
      body: JSON.stringify({ razorpay_order_id: "o1" }),
    });
    const webhookReq = new Request("http://localhost:3002/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": "raw-hmac-sig",
        "x-razorpay-event-id": "evt_123",
      },
      body: '{ "event":  "payment.captured" }',
    });

    await verifyPost(verifyReq);
    await webhookPost(webhookReq);

    expect(mockProxy).toHaveBeenNthCalledWith(1, verifyReq, "/api/razorpay/verify");
    expect(mockProxy).toHaveBeenNthCalledWith(2, webhookReq, "/api/webhooks/razorpay");
  });
});
