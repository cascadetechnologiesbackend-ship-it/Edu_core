import { describe, it, expect, vi, beforeEach } from "vitest";

const cookieStoreMock = vi.hoisted(() => ({
  pairs: [] as Array<{ name: string; value: string }>,
}));

vi.mock("next/headers", () => ({
  cookies: () => ({
    getAll: () => cookieStoreMock.pairs,
  }),
  headers: () => new Headers(),
}));

const mockBackendFetch = vi.fn();

vi.mock("../apiClient", () => ({
  backendFetch: (path: string, opts: any) => mockBackendFetch(path, opts),
  getBackendInternalUrl: () => "http://127.0.0.1:4000",
}));

import { getBackendServerAuth } from "../serverApiClient";

describe("Frontend SSR Auth Boundary (Fastify /api/auth/me Revocation Check)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cookieStoreMock.pairs = [{ name: "schoolmitra_session", value: "jwt-token" }];
  });

  it("returns verified SUPER_ADMIN session when Fastify /api/auth/me succeeds", async () => {
    mockBackendFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: {
        user: {
          id: "sa-1",
          role: "SUPER_ADMIN",
          email: "superadmin@schoolmitra.com",
          name: "Super Admin",
          schoolId: null,
        },
        school: null,
        impersonation: null,
      },
    });

    const session = await getBackendServerAuth();
    expect(mockBackendFetch).toHaveBeenCalledWith("/api/auth/me", {
      method: "GET",
      cookieHeader: "schoolmitra_session=jwt-token",
    });
    expect(session?.user?.id).toBe("sa-1");
    expect(session?.user?.role).toBe("SUPER_ADMIN");
  });

  it("returns null immediately when Fastify returns 401 for deactivated or revoked token", async () => {
    mockBackendFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      data: { error: "Session revoked" },
    });

    const session = await getBackendServerAuth();
    expect(session).toBeNull();
  });

  it("fails closed returning null when backend response lacks a verified user id", async () => {
    mockBackendFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      data: { user: null, school: null, impersonation: null },
    });

    const session = await getBackendServerAuth();
    expect(session).toBeNull();
  });
});
