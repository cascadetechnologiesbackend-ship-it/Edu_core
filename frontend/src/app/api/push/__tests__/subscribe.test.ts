import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockProxyBackendRequest = vi.fn();

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: (req: Request, path: string) =>
    mockProxyBackendRequest(req, path),
}));

import { POST } from "../subscribe/route";

describe("POST /api/push/subscribe Proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const validPayload = {
    endpoint: "https://fcm.googleapis.com/fcm/send/sample-token-123",
    keys: {
      p256dh: "BM1234567890abcdefghijklmnopqrstuvwxyz",
      auth: "auth1234567890",
    },
  };

  it("forwards POST /api/push/subscribe to Fastify and preserves 401/400/200 responses", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    );
    const unauthReq = new NextRequest("http://localhost:3002/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(validPayload),
    });
    const unauthRes = await POST(unauthReq);
    expect(mockProxyBackendRequest).toHaveBeenCalledWith(
      unauthReq,
      "/api/push/subscribe",
    );
    expect(unauthRes.status).toBe(401);

    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Invalid subscription payload" }), {
        status: 400,
      }),
    );
    const badReq = new NextRequest("http://localhost:3002/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: "not-a-valid-url" }),
    });
    const badRes = await POST(badReq);
    expect(badRes.status).toBe(400);

    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const okReq = new NextRequest("http://localhost:3002/api/push/subscribe", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        cookie: "schoolmitra_session=jwt",
      },
      body: JSON.stringify(validPayload),
    });
    const okRes = await POST(okReq);
    expect(okRes.status).toBe(200);
  });
});
