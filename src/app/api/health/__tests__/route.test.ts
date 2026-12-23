import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "../route";

const mockProxyBackendRequest = vi.fn();

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: (req: Request, path: string) =>
    mockProxyBackendRequest(req, path),
}));

describe("Health Check API Proxy Route (/api/health)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards GET /api/health to Fastify and preserves 200 ok payload", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ status: "ok", database: "ok", redis: "ok" }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const req = new Request("http://localhost:3002/api/health");
    const res = await GET(req);
    expect(mockProxyBackendRequest).toHaveBeenCalledWith(req, "/api/health");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.status).toBe("ok");
  });

  it("preserves 503 degraded/error status from Fastify backend", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ status: "error", database: "error" }),
        { status: 503, headers: { "content-type": "application/json" } },
      ),
    );

    const req = new Request("http://localhost:3002/api/health");
    const res = await GET(req);
    expect(res.status).toBe(503);
    const data = await res.json();
    expect(data.status).toBe("error");
  });
});
