import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "../route";

const { mockProxy } = vi.hoisted(() => ({
  mockProxy: vi.fn(),
}));

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: mockProxy,
}));

describe("POST /api/webhooks/razorpay proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards raw webhook payload and signature headers untouched to Fastify /api/webhooks/razorpay", async () => {
    mockProxy.mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const rawBody =
      '{ "event":  "payment.captured", "payload": { "payment": { "entity": { "id": "pay_1" } } } }';
    const req = new Request("http://localhost:3002/api/webhooks/razorpay", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": "hmac_sha256_sig_hex",
        "x-razorpay-event-id": "evt_raw_1",
      },
      body: rawBody,
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(mockProxy).toHaveBeenCalledWith(req, "/api/webhooks/razorpay");
  });
});
