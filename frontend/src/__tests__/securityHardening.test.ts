import { describe, it, expect, vi, beforeEach } from "vitest";
import { sanitizeHtml } from "@/lib/sanitizeHtml";

const mockProxyBackendRequest = vi.fn();

vi.mock("@/lib/serverApiClient", () => ({
  proxyBackendRequest: (req: Request, path: string) =>
    mockProxyBackendRequest(req, path),
}));

import { GET as healthGet } from "@/app/api/health/route";
import { POST as uploadPost } from "@/app/api/upload/route";

describe("Security Hardening Regression Suite", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Stored XSS Sanitization (sanitizeHtml)", () => {
    it("strips script tags, event handlers, and javascript: URIs", () => {
      const payload =
        '<p>Holiday Notice</p><script>alert(1)</script><img src=x onerror="fetch(\'https://evil\')"><a href="javascript:alert(2)">Click</a><a href="https://school.edu">Safe</a>';
      const cleaned = sanitizeHtml(payload);

      expect(cleaned).not.toContain("<script");
      expect(cleaned).not.toContain("onerror");
      expect(cleaned).not.toContain("javascript:");
      expect(cleaned).toContain("Holiday Notice");
      expect(cleaned).toContain("https://school.edu");
    });

    it("strips dangerous svg/iframe payloads", () => {
      const payload = '<svg onload="alert(1)"><iframe src="https://evil.com"></iframe>Hello';
      const cleaned = sanitizeHtml(payload);

      expect(cleaned).not.toContain("<svg");
      expect(cleaned).not.toContain("<iframe");
      expect(cleaned).toContain("Hello");
    });
  });

  describe("/api/health & /api/upload Proxy Boundary", () => {
    it("forwards /api/health to Fastify and preserves production redaction statuses", async () => {
      mockProxyBackendRequest.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Database connectivity check failed" }), {
          status: 503,
        }),
      );
      const req = new Request("http://localhost:3000/api/health", {
        headers: { "x-health-token": "token" },
      });
      const res = await healthGet(req);
      expect(mockProxyBackendRequest).toHaveBeenCalledWith(req, "/api/health");
      expect(res.status).toBe(503);
    });

    it("forwards /api/upload to Fastify preserving extension block (400) and presigned allow (200)", async () => {
      mockProxyBackendRequest.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Disallowed extension" }), { status: 400 }),
      );
      const badReq = new Request("http://localhost:3000/api/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: "evil.html", contentType: "text/html" }),
      });
      const badRes = await uploadPost(badReq);
      expect(mockProxyBackendRequest).toHaveBeenCalledWith(badReq, "/api/upload");
      expect(badRes.status).toBe(400);

      mockProxyBackendRequest.mockResolvedValueOnce(
        new Response(JSON.stringify({ url: "https://s3.example/presigned" }), { status: 200 }),
      );
      const okReq = new Request("http://localhost:3000/api/upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: "marksheet.pdf", contentType: "application/pdf" }),
      });
      const okRes = await uploadPost(okReq);
      expect(okRes.status).toBe(200);
    });
  });
});
