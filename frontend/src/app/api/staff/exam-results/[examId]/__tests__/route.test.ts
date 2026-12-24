import { describe, it, expect, vi, beforeEach } from "vitest";
import { GET } from "../route";

const mockProxyBackendRequest = vi.fn();

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: (req: Request, path: string) =>
    mockProxyBackendRequest(req, path),
}));

describe("Sprint S12.1 Layer 3: Staff Exam Results API Proxy (SEC-API-003)", () => {
  const examAId = "aaaaaaa1-1111-4aaa-8aaa-111111111111";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards GET /api/staff/exam-results/[examId] cleanly to Fastify with URI encoding", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 }),
    );
    const req = new Request(
      `http://localhost:3002/api/staff/exam-results/${examAId}`,
    );
    const res = await GET(req, { params: { examId: examAId } });

    expect(mockProxyBackendRequest).toHaveBeenCalledWith(
      req,
      `/api/staff/exam-results/${encodeURIComponent(examAId)}`,
    );
    expect(res.status).toBe(401);
  });

  it("encodes path parameters safely to prevent path traversal into Fastify", async () => {
    mockProxyBackendRequest.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Exam not found" }), { status: 404 }),
    );
    const rawId = "../other-exam";
    const req = new Request("http://localhost:3002/api/staff/exam-results/x");
    const res = await GET(req, { params: { examId: rawId } });

    expect(mockProxyBackendRequest).toHaveBeenCalledWith(
      req,
      "/api/staff/exam-results/..%2Fother-exam",
    );
    expect(res.status).toBe(404);
  });
});
