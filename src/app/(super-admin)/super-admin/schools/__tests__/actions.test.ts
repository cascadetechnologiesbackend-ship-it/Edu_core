import { describe, it, expect, vi, beforeEach } from "vitest";

const mockServerTrpcMutation = vi.fn();
const mockRedirect = vi.fn((url: string) => {
  const err: any = new Error(`NEXT_REDIRECT:${url}`);
  err.digest = `NEXT_REDIRECT;replace;${url}`;
  throw err;
});
const cookieSetMock = vi.fn((..._args: any[]) => {});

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

vi.mock("@/lib/serverApiClient", () => ({
  serverTrpcMutation: (...args: any[]) => mockServerTrpcMutation(...args),
  serverTrpcQuery: vi.fn(),
}));

import { startImpersonationAction } from "../actions";

describe("startImpersonationAction & Platform Boundary (R0)", () => {
  const schoolId = "c1111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("propagates FORBIDDEN when Fastify rejects non-SUPER_ADMIN or impersonating caller", async () => {
    mockServerTrpcMutation.mockRejectedValue(
      new Error("FORBIDDEN: Super Admin platform privilege required"),
    );

    const fd = new FormData();
    fd.set("schoolId", schoolId);

    await expect(startImpersonationAction(fd)).rejects.toThrow(/FORBIDDEN/);
    expect(cookieSetMock).not.toHaveBeenCalled();
  });

  it("propagates FORBIDDEN for invalid or missing schoolId", async () => {
    mockServerTrpcMutation.mockRejectedValue(
      new Error("FORBIDDEN: Valid target school ID is required for impersonation."),
    );

    const fd = new FormData();
    fd.set("schoolId", "not-a-uuid");
    await expect(startImpersonationAction(fd)).rejects.toThrow(/FORBIDDEN/);
  });

  it("sets HttpOnly sm_impersonation cookie and redirects when Fastify succeeds", async () => {
    mockServerTrpcMutation.mockResolvedValue({
      success: true,
      token: "signed.jwt.token",
      schoolName: "Verified School Name",
    });

    const fd = new FormData();
    fd.set("schoolId", schoolId);

    await expect(startImpersonationAction(fd)).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    expect(mockServerTrpcMutation).toHaveBeenCalledWith("platform.startImpersonation", {
      schoolId,
    });
    expect(cookieSetMock).toHaveBeenCalledWith(
      "sm_impersonation",
      "signed.jwt.token",
      expect.objectContaining({
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      }),
    );
  });
});
