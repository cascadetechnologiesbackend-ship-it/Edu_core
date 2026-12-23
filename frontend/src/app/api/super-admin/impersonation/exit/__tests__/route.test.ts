import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "../route";

const mockProxyBackendRequest = vi.fn();

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: (req: Request, path: string) =>
    mockProxyBackendRequest(req, path),
}));

describe("POST /api/super-admin/impersonation/exit Proxy (R0)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards POST to Fastify impersonation exit endpoint and preserves 401/403", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    );
    const unauthReq = new Request(
      "http://localhost:3002/api/super-admin/impersonation/exit",
      { method: "POST" },
    );
    const unauthRes = await POST(unauthReq);
    expect(mockProxyBackendRequest).toHaveBeenCalledWith(
      unauthReq,
      "/api/super-admin/impersonation/exit",
    );
    expect(unauthRes.status).toBe(401);

    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 }),
    );
    const forbiddenReq = new Request(
      "http://localhost:3002/api/super-admin/impersonation/exit",
      { method: "POST" },
    );
    const forbiddenRes = await POST(forbiddenReq);
    expect(forbiddenRes.status).toBe(403);
  });

  it("forwards verified SUPER_ADMIN exit response and Set-Cookie clear header", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "set-cookie": "sm_impersonation=; Path=/; Max-Age=0; HttpOnly",
        },
      }),
    );

    const req = new Request(
      "http://localhost:3002/api/super-admin/impersonation/exit",
      { method: "POST", headers: { cookie: "schoolmitra_session=jwt" } },
    );
    const res = await POST(req);
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ success: true });
    expect(res.headers.get("set-cookie")).toContain("sm_impersonation=;");
  });
});
