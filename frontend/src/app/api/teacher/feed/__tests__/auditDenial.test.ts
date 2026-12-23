import { describe, it, expect, vi, beforeEach } from "vitest";

const mockProxyBackendRequest = vi.fn();

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: (req: Request, path: string) =>
    mockProxyBackendRequest(req, path),
}));

import { GET, POST } from "../route";

describe("GET / POST /api/teacher/feed Proxy (R1)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards GET /api/teacher/feed to Fastify and preserves 403 fail-closed denial", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "FORBIDDEN: Teacher access required" }), {
        status: 403,
      }),
    );

    const req = new Request("http://localhost:3099/api/teacher/feed");
    const res = await GET(req);

    expect(mockProxyBackendRequest).toHaveBeenCalledWith(req, "/api/teacher/feed");
    expect(res.status).toBe(403);
  });

  it("forwards POST /api/teacher/feed dismissals to Fastify", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );

    const req = new Request("http://localhost:3099/api/teacher/feed", {
      method: "POST",
      body: JSON.stringify({ cardId: "c-1" }),
    });
    const res = await POST(req);

    expect(mockProxyBackendRequest).toHaveBeenCalledWith(req, "/api/teacher/feed");
    expect(res.status).toBe(200);
  });
});
