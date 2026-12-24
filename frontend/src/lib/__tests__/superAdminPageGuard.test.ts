import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const redirectMock = vi.fn((url: string): never => {
  const err = new Error(`NEXT_REDIRECT:${url}`) as Error & { url?: string };
  err.url = url;
  throw err;
});

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
}));

const getBackendServerAuthMock = vi.fn();
vi.mock("@/lib/serverApiClient", () => ({
  getBackendServerAuth: () => getBackendServerAuthMock(),
}));

import { requireSuperAdminPlatformPage } from "../superAdminPageGuard";

describe("requireSuperAdminPlatformPage (AG-01)", () => {
  const originalBasePath = process.env.NEXT_PUBLIC_BASE_PATH;

  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.NEXT_PUBLIC_BASE_PATH;
  });

  afterEach(() => {
    if (originalBasePath === undefined) {
      delete process.env.NEXT_PUBLIC_BASE_PATH;
    } else {
      process.env.NEXT_PUBLIC_BASE_PATH = originalBasePath;
    }
  });

  it("allows an active non-impersonating SUPER_ADMIN through without redirecting", async () => {
    getBackendServerAuthMock.mockResolvedValue({
      user: {
        id: "sa-1",
        schoolId: null,
        role: "SUPER_ADMIN",
        email: "sa@schoolmitra.in",
      },
      impersonation: null,
    });

    const ctx = await requireSuperAdminPlatformPage("/super-admin/audit");
    expect(ctx.role).toBe("SUPER_ADMIN");
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("redirects unauthenticated requests to /login with encoded callbackUrl", async () => {
    getBackendServerAuthMock.mockResolvedValue(null);

    await expect(requireSuperAdminPlatformPage("/super-admin/dpdp")).rejects.toThrow(
      "NEXT_REDIRECT:/login?callbackUrl=%2Fsuper-admin%2Fdpdp",
    );
  });

  it("redirects invalid or missing session fail-closed to /login", async () => {
    getBackendServerAuthMock.mockResolvedValue({ user: null });

    await expect(requireSuperAdminPlatformPage("/super-admin/schools")).rejects.toThrow(
      "NEXT_REDIRECT:/login?callbackUrl=%2Fsuper-admin%2Fschools",
    );
  });

  it("blocks actively impersonating SUPER_ADMIN sessions and redirects to /dashboard", async () => {
    getBackendServerAuthMock.mockResolvedValue({
      user: {
        id: "sa-1",
        schoolId: "sch-1",
        role: "SUPER_ADMIN",
        email: "sa@schoolmitra.in",
      },
      impersonation: { isImpersonating: true, schoolId: "sch-1" },
    });

    await expect(requireSuperAdminPlatformPage("/super-admin/dashboard")).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard",
    );
  });

  it("blocks non-SUPER_ADMIN school roles and redirects away from platform pages", async () => {
    getBackendServerAuthMock.mockResolvedValue({
      user: {
        id: "t-1",
        schoolId: "sch-1",
        role: "TEACHER",
        email: "t@schoolmitra.in",
      },
      impersonation: null,
    });

    await expect(requireSuperAdminPlatformPage("/super-admin/templates")).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard",
    );
  });

  it("preserves NEXT_PUBLIC_BASE_PATH on both /login and /dashboard redirects", async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = "/erp";

    getBackendServerAuthMock.mockResolvedValue(null);
    await expect(requireSuperAdminPlatformPage("/super-admin/dashboard")).rejects.toThrow(
      "NEXT_REDIRECT:/erp/login?callbackUrl=%2Ferp%2Fsuper-admin%2Fdashboard",
    );

    getBackendServerAuthMock.mockResolvedValue({
      user: { id: "u-1", role: "SCHOOL_ADMIN", schoolId: "s-1", email: "a@b.c" },
    });
    await expect(requireSuperAdminPlatformPage("/super-admin/dashboard")).rejects.toThrow(
      "NEXT_REDIRECT:/erp/dashboard",
    );
  });
});
