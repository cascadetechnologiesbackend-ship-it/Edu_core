import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const redirectMock = vi.fn((url: string): never => {
  const err = new Error(`NEXT_REDIRECT:${url}`) as Error & { url?: string };
  err.url = url;
  throw err;
});

vi.mock("next/navigation", () => ({
  redirect: (url: string) => redirectMock(url),
}));

const requireAuthMock = vi.fn();
vi.mock("@/lib/serverAuth", () => ({
  requireAuth: (...args: any[]) => requireAuthMock(...args),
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
    requireAuthMock.mockResolvedValue({
      userId: "sa-1",
      schoolId: null,
      role: "SUPER_ADMIN",
      email: "sa@schoolmitra.in",
    });

    const ctx = await requireSuperAdminPlatformPage("/super-admin/audit");
    expect(ctx.role).toBe("SUPER_ADMIN");
    expect(requireAuthMock).toHaveBeenCalledWith(["SUPER_ADMIN"]);
    expect(redirectMock).not.toHaveBeenCalled();
  });

  it("redirects unauthenticated requests to /login with encoded callbackUrl", async () => {
    requireAuthMock.mockRejectedValue(new Error("UNAUTHORIZED"));

    await expect(requireSuperAdminPlatformPage("/super-admin/dpdp")).rejects.toThrow(
      "NEXT_REDIRECT:/login?callbackUrl=%2Fsuper-admin%2Fdpdp",
    );
  });

  it("redirects invalid or expired impersonation state (UNAUTHORIZED) fail-closed to /login", async () => {
    requireAuthMock.mockRejectedValue(new Error("UNAUTHORIZED: Impersonation session expired"));

    await expect(requireSuperAdminPlatformPage("/super-admin/schools")).rejects.toThrow(
      "NEXT_REDIRECT:/login?callbackUrl=%2Fsuper-admin%2Fschools",
    );
  });

  it("blocks actively impersonating SUPER_ADMIN sessions (FORBIDDEN) and redirects to /dashboard", async () => {
    requireAuthMock.mockRejectedValue(
      new Error(
        "FORBIDDEN: Platform SUPER_ADMIN actions are blocked while impersonating a school. Exit impersonation first.",
      ),
    );

    await expect(requireSuperAdminPlatformPage("/super-admin/dashboard")).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard",
    );
  });

  it("blocks non-SUPER_ADMIN school roles (FORBIDDEN) and redirects away from platform pages", async () => {
    requireAuthMock.mockRejectedValue(
      new Error("FORBIDDEN: requires roles [SUPER_ADMIN], got TEACHER"),
    );

    await expect(requireSuperAdminPlatformPage("/super-admin/templates")).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard",
    );
  });

  it("preserves NEXT_PUBLIC_BASE_PATH on both /login and /dashboard redirects", async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = "/erp";

    requireAuthMock.mockRejectedValueOnce(new Error("UNAUTHORIZED"));
    await expect(requireSuperAdminPlatformPage("/super-admin/audit")).rejects.toThrow(
      "NEXT_REDIRECT:/erp/login?callbackUrl=%2Ferp%2Fsuper-admin%2Faudit",
    );

    requireAuthMock.mockRejectedValueOnce(new Error("FORBIDDEN: Active impersonation"));
    await expect(requireSuperAdminPlatformPage("/super-admin/audit")).rejects.toThrow(
      "NEXT_REDIRECT:/erp/dashboard",
    );
  });
});
