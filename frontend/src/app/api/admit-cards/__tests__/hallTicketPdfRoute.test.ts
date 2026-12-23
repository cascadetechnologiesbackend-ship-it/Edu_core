import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "crypto";
import { NextRequest } from "next/server";

const mockProxyBackendRequest = vi.fn();

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: (...args: any[]) => mockProxyBackendRequest(...args),
}));

import { GET } from "../[studentId]/[examId]/pdf/route";

describe("GET /api/admit-cards/[studentId]/[examId]/pdf proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("forwards admit card PDF request to Fastify backend via proxyBackendRequest", async () => {
    const studentId = crypto.randomUUID();
    const examId = crypto.randomUUID();
    const expected = new Response("%PDF-1.4\nMOCK", {
      status: 200,
      headers: { "Content-Type": "application/pdf" },
    });
    mockProxyBackendRequest.mockResolvedValue(expected);

    const req = new NextRequest(
      `http://localhost/api/admit-cards/${studentId}/${examId}/pdf`,
    );
    const res = await GET(req, { params: { studentId, examId } });

    expect(mockProxyBackendRequest).toHaveBeenCalledWith(
      req,
      `/api/admit-cards/${studentId}/${examId}/pdf`,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
  });
});
