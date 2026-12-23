import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockProxyBackendRequest = vi.fn();

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: (req: Request, path: string) =>
    mockProxyBackendRequest(req, path),
}));

import { POST } from "../route";

describe("Web Vitals Ingest API Proxy (/api/telemetry/vitals)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards valid Web Vitals batch payload to Fastify and preserves 200 response", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: true, count: 3 }), { status: 200 }),
    );
    const req = new NextRequest("http://localhost:3002/api/telemetry/vitals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        appVersion: "6.0.0",
        metrics: [],
      }),
    });

    const res = await POST(req);
    expect(mockProxyBackendRequest).toHaveBeenCalledWith(req, "/api/telemetry/vitals");
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.count).toBe(3);
  });

  it("preserves 400 / 422 / 429 validation and rate-limit statuses from Fastify", async () => {
    for (const status of [400, 422, 429]) {
      mockProxyBackendRequest.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Rejected" }), { status }),
      );
      const req = new NextRequest("http://localhost:3002/api/telemetry/vitals", {
        method: "POST",
      });
      const res = await POST(req);
      expect(res.status).toBe(status);
    }
  });
});
