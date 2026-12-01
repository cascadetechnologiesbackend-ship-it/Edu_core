import { describe, it, expect, vi, beforeEach } from "vitest";

const cookieStoreMock = {
  get: vi.fn(),
  set: vi.fn(),
};

vi.mock("next/headers", () => ({
  cookies: () => cookieStoreMock,
}));

const mockGetCachedSession = vi.fn();
vi.mock("@/lib/serverAuth", () => ({
  getCachedSession: () => mockGetCachedSession(),
}));

const mockLogPlatformAuditEvent = vi.fn(async (_params?: any) => {});
vi.mock("@/lib/auditLogger", () => ({
  logPlatformAuditEvent: (params: any) => mockLogPlatformAuditEvent(params),
}));

import { POST } from "../route";
import { signImpersonationToken } from "@/lib/impersonation";

describe("POST /api/super-admin/impersonation/exit (R0)", () => {
  const superAdminId = "a1111111-1111-4111-8111-111111111111";
  const otherAdminId = "b2222222-2222-4222-8222-222222222222";
  const schoolId = "c1111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 Unauthorized when unauthenticated or Super Admin is deactivated", async () => {
    mockGetCachedSession.mockResolvedValue(null);
    const res = await POST();
    expect(res.status).toBe(401);
    expect(cookieStoreMock.set).not.toHaveBeenCalled();
  });

  it("returns 403 Forbidden when authenticated non-SUPER_ADMIN tries to exit impersonation", async () => {
    mockGetCachedSession.mockResolvedValue({
      user: { id: "user-1", role: "SCHOOL_ADMIN", schoolId },
    });
    const res = await POST();
    expect(res.status).toBe(403);
    expect(cookieStoreMock.set).not.toHaveBeenCalled();
  });

  it("logs EXIT_IMPERSONATION and clears sm_impersonation cookie for matching active SUPER_ADMIN", async () => {
    mockGetCachedSession.mockResolvedValue({
      user: { id: superAdminId, role: "SUPER_ADMIN", email: "superadmin@schoolmitra.com" },
    });

    const token = signImpersonationToken({
      superAdminId,
      superAdminEmail: "superadmin@schoolmitra.com",
      schoolId,
      schoolName: "Greenwood Academy",
      role: "SCHOOL_ADMIN",
    });
    cookieStoreMock.get.mockReturnValue({ value: token });

    const res = await POST();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ success: true });
    expect(mockLogPlatformAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        superAdminId,
        action: "EXIT_IMPERSONATION",
        targetSchoolId: schoolId,
      }),
    );
    expect(cookieStoreMock.set).toHaveBeenCalledWith(
      "sm_impersonation",
      "",
      expect.objectContaining({ path: "/", maxAge: 0, httpOnly: true }),
    );
  });

  it("still clears stale/mismatched cookie for SUPER_ADMIN without logging foreign EXIT_IMPERSONATION", async () => {
    mockGetCachedSession.mockResolvedValue({
      user: { id: superAdminId, role: "SUPER_ADMIN", email: "superadmin@schoolmitra.com" },
    });

    const foreignToken = signImpersonationToken({
      superAdminId: otherAdminId,
      superAdminEmail: "other@schoolmitra.com",
      schoolId,
      schoolName: "Greenwood Academy",
      role: "SCHOOL_ADMIN",
    });
    cookieStoreMock.get.mockReturnValue({ value: foreignToken });

    const res = await POST();
    expect(res.status).toBe(200);
    expect(mockLogPlatformAuditEvent).not.toHaveBeenCalled();
    expect(cookieStoreMock.set).toHaveBeenCalledWith(
      "sm_impersonation",
      "",
      expect.objectContaining({ maxAge: 0 }),
    );
  });

  it("clears forged, expired, or absent impersonation cookies for valid SUPER_ADMIN without logging EXIT_IMPERSONATION", async () => {
    mockGetCachedSession.mockResolvedValue({
      user: { id: superAdminId, role: "SUPER_ADMIN", email: "superadmin@schoolmitra.com" },
    });

    // Forged cookie
    cookieStoreMock.get.mockReturnValueOnce({ value: "tampered.payload" });
    const forgedRes = await POST();
    expect(forgedRes.status).toBe(200);
    expect(mockLogPlatformAuditEvent).not.toHaveBeenCalled();

    // Expired cookie
    const expiredToken = signImpersonationToken(
      {
        superAdminId,
        superAdminEmail: "superadmin@schoolmitra.com",
        schoolId,
        schoolName: "Greenwood Academy",
        role: "SCHOOL_ADMIN",
      },
      -10,
    );
    cookieStoreMock.get.mockReturnValueOnce({ value: expiredToken });
    const expiredRes = await POST();
    expect(expiredRes.status).toBe(200);
    expect(mockLogPlatformAuditEvent).not.toHaveBeenCalled();

    // No cookie present
    cookieStoreMock.get.mockReturnValueOnce(undefined);
    const emptyRes = await POST();
    expect(emptyRes.status).toBe(200);
    expect(mockLogPlatformAuditEvent).not.toHaveBeenCalled();
    expect(cookieStoreMock.set).toHaveBeenCalledTimes(3);
  });
});
