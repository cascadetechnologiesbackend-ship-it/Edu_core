import { describe, it, expect, vi, beforeEach } from "vitest";
import { getCachedSession, requireAuth, runWithRequestAuthContext } from "../serverAuth";
import { db } from "@schoolmitra/database";

vi.mock("@schoolmitra/database", () => {
  const mockSelect = vi.fn();
  const mockDb: any = {
    select: mockSelect,
    execute: vi.fn().mockResolvedValue({}),
    transaction: vi.fn(async (cb: (tx: any) => Promise<any>): Promise<any> => cb(mockDb)),
  };
  return {
    db: mockDb,
  };
});

vi.mock("@schoolmitra/database/client", async () => await import("@schoolmitra/database"));

vi.mock("../tenant", () => ({
  withTenant: vi.fn(async (_schoolId: string, cb: any) => cb(db)),
  withPlatformContext: vi.fn(async (cb: any) => cb(db)),
}));

describe("serverAuth Hardened Session & Fail-Closed Checks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null when no session is bound in request context", async () => {
    const session = await runWithRequestAuthContext({ session: null }, () =>
      getCachedSession(),
    );
    expect(session).toBeNull();
  });

  it("fails closed (returns null) when DB throws an error during status check", async () => {
    vi.mocked(db.select).mockImplementation(() => {
      throw new Error("PostgreSQL connection terminated unexpectedly");
    });

    const session = await runWithRequestAuthContext(
      {
        session: {
          user: {
            id: "user-test-1",
            role: "TEACHER",
            email: "teacher@school.edu",
            schoolId: null,
          },
        },
      },
      () => getCachedSession(),
    );
    expect(session).toBeNull();
  });

  it("returns null when user is marked inactive in database", async () => {
    vi.mocked(db.select).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([{ isActive: false, sessionVersion: 1 }]),
        }),
      }),
    } as any);

    const session = await runWithRequestAuthContext(
      {
        session: {
          user: {
            id: "user-test-inactive",
            role: "TEACHER",
            email: "teacher@school.edu",
            schoolId: null,
          },
        },
      },
      () => getCachedSession(),
    );
    expect(session).toBeNull();
  });

  it("returns null when user has no matching role in database (stale/revoked session)", async () => {
    let callCount = 0;
    vi.mocked(db.select).mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([{ isActive: true, sessionVersion: 1 }]),
            }),
          }),
        } as any;
      }
      return {
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([]),
            }),
          }),
        }),
      } as any;
    });

    const session = await runWithRequestAuthContext(
      {
        session: {
          user: {
            id: "user-test-role-mismatch",
            role: "ADMIN",
            email: "admin@school.edu",
            schoolId: null,
          },
        },
      },
      () => getCachedSession(),
    );
    expect(session).toBeNull();
  });

  it("returns session when user is active and role matches", async () => {
    const validSession = {
      user: {
        id: "user-test-valid",
        role: "TEACHER",
        email: "teacher@school.edu",
        schoolId: null,
      },
    };

    let callCount = 0;
    vi.mocked(db.select).mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return {
          from: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([{ isActive: true, sessionVersion: 1 }]),
            }),
          }),
        } as any;
      }
      return {
        from: vi.fn().mockReturnValue({
          innerJoin: vi.fn().mockReturnValue({
            where: vi.fn().mockReturnValue({
              limit: vi.fn().mockResolvedValue([{ id: "ur-123" }]),
            }),
          }),
        }),
      } as any;
    });

    const session = await runWithRequestAuthContext({ session: validSession }, () =>
      getCachedSession(),
    );
    expect(session).toEqual(validSession);
  });

  it("requireAuth throws UNAUTHORIZED when session is invalid", async () => {
    await expect(
      runWithRequestAuthContext({ session: null }, () => requireAuth()),
    ).rejects.toThrow("UNAUTHORIZED");
  });
});
