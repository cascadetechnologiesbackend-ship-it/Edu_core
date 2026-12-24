import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "../order/route";

const { mockProxy } = vi.hoisted(() => ({
  mockProxy: vi.fn(),
}));

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: mockProxy,
}));

describe("POST /api/razorpay/order proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("delegates order creation to Fastify backend /api/razorpay/order", async () => {
    mockProxy.mockResolvedValue(
      new Response(JSON.stringify({ id: "order_123" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const req = new Request("http://localhost:3002/api/razorpay/order", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ invoiceId: "inv_1", amount: 5000 }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockProxy).toHaveBeenCalledWith(req, "/api/razorpay/order");
  });
});
