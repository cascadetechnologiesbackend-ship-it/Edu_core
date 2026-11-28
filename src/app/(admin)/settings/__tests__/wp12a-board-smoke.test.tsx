import { describe, it, expect, vi } from "vitest";
import { assertRouteAccess } from "@/lib/routeGuards";

const { mockRequireAuth, mockRequireSchool } = vi.hoisted(() => ({
  mockRequireAuth: vi.fn(),
  mockRequireSchool: vi.fn().mockResolvedValue({ id: "sch-1", name: "Test School" }),
}));

vi.mock("@/lib/serverAuth", () => ({
  requireAuth: mockRequireAuth,
  requireSchool: mockRequireSchool,
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

vi.mock("@schoolmitra/backend/lib/boardProfileService", () => ({
  executeBoardSwitch: vi.fn(),
  previewBoardSwitch: vi.fn(),
}));

import { executeBoardSwitchAction } from "../board-switch/actions";

describe("WP12a Board Settings RBAC & Principal Approval Guard", () => {
  it("allows PRINCIPAL, SCHOOL_ADMIN, SUPER_ADMIN on board settings and blocks TEACHER/PARENT/STUDENT/ACCOUNTANT", () => {
    const actor = { id: "u-1", email: "user@school.test" };

    for (const route of ["/settings/board-profile", "/settings/board-switch"]) {
      expect(assertRouteAccess("PRINCIPAL", route, actor).allowed).toBe(true);
      expect(assertRouteAccess("SCHOOL_ADMIN", route, actor).allowed).toBe(true);
      expect(assertRouteAccess("SUPER_ADMIN", route, actor).allowed).toBe(true);

      expect(assertRouteAccess("TEACHER", route, actor).allowed).toBe(false);
      expect(assertRouteAccess("PARENT", route, actor).allowed).toBe(false);
      expect(assertRouteAccess("STUDENT", route, actor).allowed).toBe(false);
      expect(assertRouteAccess("ACCOUNTANT", route, actor).allowed).toBe(false);
    }
  });

  it("fails closed on executeBoardSwitchAction for non-PRINCIPAL/SUPER_ADMIN roles", async () => {
    mockRequireAuth.mockRejectedValueOnce(new Error("Forbidden"));
    const res = await executeBoardSwitchAction({
      targetAcademicYearId: "11111111-1111-1111-1111-111111111111",
      targetBoard: "ICSE",
    });
    expect(res.success).toBe(false);
  });
});
