import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "../verify/route";

const { mockProxy } = vi.hoisted(() => ({
  mockProxy: vi.fn(),
}));

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: mockProxy,
}));

describe("POST /api/razorpay/verify proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("delegates verification to Fastify backend /api/razorpay/verify", async () => {
    mockProxy.mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const req = new Request("http://localhost:3002/api/razorpay/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        razorpay_order_id: "order_1",
        razorpay_payment_id: "pay_1",
        razorpay_signature: "sig_1",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockProxy).toHaveBeenCalledWith(req, "/api/razorpay/verify");
  });
});
