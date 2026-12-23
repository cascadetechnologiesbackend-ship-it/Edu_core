import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mockProxyBackendRequest = vi.fn();

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: (req: Request, path: string) =>
    mockProxyBackendRequest(req, path),
}));

import { POST } from "../route";

describe("POST /api/ux-events Proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards unauthenticated or missing-schoolId denials cleanly from Fastify", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    );
    const req = new NextRequest("http://localhost:3002/api/ux-events", {
      method: "POST",
      body: JSON.stringify({ screen: "/dashboard", elementId: "x", action: "click" }),
    });
    const res = await POST(req);
    expect(mockProxyBackendRequest).toHaveBeenCalledWith(req, "/api/ux-events");
    expect(res.status).toBe(401);
  });

  it("forwards valid telemetry event payloads and preserves 200 JSON responses", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const req = new NextRequest("http://localhost:3002/api/ux-events", {
      method: "POST",
      headers: { cookie: "schoolmitra_session=jwt" },
      body: JSON.stringify({
        screen: "/dashboard",
        elementId: "card_active_exams",
        elementLabel: "Active Exams Card",
        action: "click",
      }),
    });

    const res = await POST(req);
    expect(mockProxyBackendRequest).toHaveBeenCalledWith(req, "/api/ux-events");
    expect(res.status).toBe(200);
  });
});
