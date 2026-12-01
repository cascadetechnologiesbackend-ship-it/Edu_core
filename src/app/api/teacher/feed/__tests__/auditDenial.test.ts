import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetCachedSession = vi.fn();
const mockPersistSecurityAuditEvent = vi.fn();

vi.mock("@/lib/serverAuth", () => ({
  getCachedSession: () => mockGetCachedSession(),
}));

vi.mock("@/lib/auditLogger", () => ({
  persistSecurityAuditEvent: (params: any) => mockPersistSecurityAuditEvent(params),
}));

vi.mock("@/db", () => ({
  withTenant: vi.fn(),
}));

import { GET } from "../route";

describe("GET /api/teacher/feed Denial & Audit Resilience (R1)", () => {
  const schoolId = "c1111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("logs UNAUTHORIZED_API_ACCESS via persistSecurityAuditEvent and returns 403 for STUDENT role", async () => {
    mockGetCachedSession.mockResolvedValue({
      user: { id: "stu-user-1", role: "STUDENT", schoolId, email: "student@school.edu" },
    });
    mockPersistSecurityAuditEvent.mockResolvedValue("tenant");

    const req = new Request("http://localhost:3099/api/teacher/feed");
    const res = await GET(req);

    expect(res.status).toBe(403);
    expect(mockPersistSecurityAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "UNAUTHORIZED_API_ACCESS",
        userRole: "STUDENT",
        schoolId,
        recordId: "/api/teacher/feed",
      }),
    );
  });

  it("still returns 403 Forbidden (fail-closed) if audit persistence returns error", async () => {
    mockGetCachedSession.mockResolvedValue({
      user: { id: "parent-user-1", role: "PARENT", schoolId, email: "parent@school.edu" },
    });
    mockPersistSecurityAuditEvent.mockResolvedValue("error");

    const req = new Request("http://localhost:3099/api/teacher/feed");
    const res = await GET(req);

    expect(res.status).toBe(403);
  });
});
