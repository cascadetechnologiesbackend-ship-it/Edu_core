import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "../route";

const mockProxyBackendRequest = vi.fn();

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: (req: Request, path: string) =>
    mockProxyBackendRequest(req, path),
}));

describe("AZ-02: Worker Heartbeat Health Proxy (/api/health/worker)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards GET /api/health/worker to Fastify and returns 200 alive", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: "ok",
          worker: "educore-finance-worker",
          heartbeatStatus: "alive",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );

    const req = new Request("http://localhost:3002/api/health/worker");
    const res = await GET(req);
    expect(mockProxyBackendRequest).toHaveBeenCalledWith(req, "/api/health/worker");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.heartbeatStatus).toBe("alive");
  });

  it("preserves 503 degraded status when Fastify reports stale worker", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ status: "degraded", heartbeatStatus: "stale" }),
        { status: 503, headers: { "content-type": "application/json" } },
      ),
    );

    const req = new Request("http://localhost:3002/api/health/worker");
    const res = await GET(req);
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.heartbeatStatus).toBe("stale");
  });
});
