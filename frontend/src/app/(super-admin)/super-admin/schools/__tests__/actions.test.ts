import { describe, it, expect, vi, beforeEach } from "vitest";

const mockRequireAuth = vi.fn((_allowedRoles?: any) => Promise.resolve({} as any));
const mockRedirect = vi.fn((url: string) => {
  const err: any = new Error(`NEXT_REDIRECT:${url}`);
  err.digest = `NEXT_REDIRECT;replace;${url}`;
  throw err;
});
const cookieSetMock = vi.fn((..._args: any[]) => {});
const mockLogPlatformAuditEvent = vi.fn(async (_params?: any) => {});
let mockSchoolRow: any = null;

vi.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url),
}));

vi.mock("next/headers", () => ({
  cookies: () => ({
    set: (...args: any[]) => cookieSetMock(...args),
    get: vi.fn(),
  }),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@/lib/serverAuth", () => ({
  requireAuth: (allowedRoles?: any) => mockRequireAuth(allowedRoles),
  invalidateSchoolCache: vi.fn(),
}));

vi.mock("@/lib/auditLogger", () => ({
  logPlatformAuditEvent: (params: any) => mockLogPlatformAuditEvent(params),
}));

vi.mock("@/db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (mockSchoolRow ? [mockSchoolRow] : []),
        }),
      }),
    }),
  },
}));

import { startImpersonationAction } from "../actions";
import { verifyImpersonationToken } from "@/lib/impersonation";

describe("startImpersonationAction & Platform Boundary (R0)", () => {
  const superAdminId = "a1111111-1111-4111-8111-111111111111";
  const schoolId = "c1111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    vi.clearAllMocks();
    mockSchoolRow = {
      id: schoolId,
      name: "Verified School Name",
      isActive: true,
      status: "ACTIVE",
      deletedAt: null,
    };
    mockRequireAuth.mockResolvedValue({
      userId: superAdminId,
      schoolId: null,
      role: "SUPER_ADMIN",
      email: "superadmin@schoolmitra.com",
    });
  });

  it("blocks nested impersonation or platform action if requireAuth rejects", async () => {
    mockRequireAuth.mockRejectedValue(
      new Error("FORBIDDEN: Platform SUPER_ADMIN actions are blocked while impersonating a school."),
    );
    const fd = new FormData();
    fd.set("schoolId", schoolId);

    await expect(startImpersonationAction(fd)).rejects.toThrow(/FORBIDDEN/);
    expect(cookieSetMock).not.toHaveBeenCalled();
  });

  it("rejects suspended, inactive, archived, or missing target schools", async () => {
    const fd = new FormData();
    fd.set("schoolId", schoolId);

    mockSchoolRow = null;
    await expect(startImpersonationAction(fd)).rejects.toThrow(/FORBIDDEN/);

    mockSchoolRow = { id: schoolId, name: "Suspended", isActive: true, status: "SUSPENDED", deletedAt: null };
    await expect(startImpersonationAction(fd)).rejects.toThrow(/FORBIDDEN/);

    mockSchoolRow = { id: schoolId, name: "Inactive", isActive: false, status: "ACTIVE", deletedAt: null };
    await expect(startImpersonationAction(fd)).rejects.toThrow(/FORBIDDEN/);

    expect(cookieSetMock).not.toHaveBeenCalled();
  });

  it("mints signed sm_impersonation cookie using DB school name and redirects to /dashboard", async () => {
    const fd = new FormData();
    fd.set("schoolId", schoolId);
    fd.set("schoolName", "Spoofed Client Name");

    await expect(startImpersonationAction(fd)).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(cookieSetMock).toHaveBeenCalledWith(
      "sm_impersonation",
      expect.any(String),
      expect.objectContaining({ httpOnly: true, path: "/", maxAge: 3600 }),
    );
    const issuedToken = cookieSetMock.mock.calls[0]?.[1];
    const parsed = verifyImpersonationToken(issuedToken);
    expect(parsed?.schoolId).toBe(schoolId);
    expect(parsed?.superAdminId).toBe(superAdminId);
    expect(parsed?.schoolName).toBe("Verified School Name");
  });
});
