import { describe, it, expect, vi, beforeEach } from "vitest";

let dbState: {
  superAdminRows: Array<{ isActive: boolean }>;
  userRows: Array<{ isActive: boolean; sessionVersion?: number }>;
  userRoleRows: Array<{ id: string }>;
  schoolRows: Array<{
    id: string;
    name: string;
    isActive: boolean;
    status: string;
    deletedAt: Date | null;
  }>;
  throwOnSelect?: boolean;
};

const queriedTables: string[] = [];

function getTableName(tbl: any): string {
  const sym = Object.getOwnPropertySymbols(tbl || {}).find(
    (s) => String(s).includes("OriginalName") || String(s).includes("Name"),
  );
  if (sym && typeof tbl[sym] === "string") return tbl[sym];
  return tbl?.[Symbol.for("drizzle:Name")] || tbl?._.name || "unknown";
}

const mockTx = {
  select: vi.fn(() => {
    if (dbState.throwOnSelect) {
      throw new Error("DB Connection Pool Timeout");
    }
    return {
      from: (table: any) => {
        const tableName = getTableName(table);
        queriedTables.push(tableName);

        const resolveRows = () => {
          if (tableName === "super_admin_users") return dbState.superAdminRows;
          if (tableName === "users") return dbState.userRows;
          if (tableName === "user_roles") return dbState.userRoleRows;
          if (tableName === "schools") return dbState.schoolRows;
          return [];
        };

        return {
          where: () => ({
            limit: async () => resolveRows(),
          }),
          innerJoin: () => ({
            where: () => ({
              limit: async () => resolveRows(),
            }),
          }),
        };
      },
    };
  }),
};

vi.mock("../tenant", () => ({
  withTenant: vi.fn(async (_schoolId, cb) => cb(mockTx)),
  withAuthContext: vi.fn(async (cb) => cb(mockTx)),
  withPlatformContext: vi.fn(async (cb) => cb(mockTx)),
}));

import { signImpersonationToken } from "../impersonation";
import { getCachedSession, requireAuth, runWithRequestAuthContext } from "../serverAuth";

describe("Super Admin Session Validation, Revocation & Impersonation Boundary (R0)", () => {
  const validAdminId = "a1111111-1111-4111-8111-111111111111";
  const otherAdminId = "b2222222-2222-4222-8222-222222222222";
  const schoolAId = "c1111111-1111-4111-8111-111111111111";
  const teacherId = "d3333333-3333-4333-8333-333333333333";

  beforeEach(() => {
    vi.clearAllMocks();
    queriedTables.length = 0;
    dbState = {
      superAdminRows: [],
      userRows: [],
      userRoleRows: [],
      schoolRows: [
        {
          id: schoolAId,
          name: "School A",
          isActive: true,
          status: "ACTIVE",
          deletedAt: null,
        },
      ],
      throwOnSelect: false,
    };
  });

  it("authenticates active SUPER_ADMIN strictly through super_admin_users", async () => {
    dbState.superAdminRows = [{ isActive: true }];
    const saSession = {
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
        schoolId: null,
      },
    };

    const { session, ctx } = await runWithRequestAuthContext({ session: saSession }, async () => ({
      session: await getCachedSession(),
      ctx: await requireAuth(["SUPER_ADMIN"]),
    }));

    expect(session).not.toBeNull();
    expect(session?.user?.role).toBe("SUPER_ADMIN");
    expect(queriedTables).toEqual(["super_admin_users"]);
    expect(ctx.userId).toBe(validAdminId);
    expect(ctx.role).toBe("SUPER_ADMIN");
    expect(ctx.schoolId).toBeNull();
  });

  it("never falls back to users when super_admin_users record is missing", async () => {
    dbState.superAdminRows = [];
    dbState.userRows = [{ isActive: true }];
    dbState.userRoleRows = [{ id: "role-1" }];
    const saSession = {
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
        schoolId: null,
      },
    };

    const session = await runWithRequestAuthContext({ session: saSession }, () =>
      getCachedSession(),
    );
    expect(session).toBeNull();
    expect(queriedTables).toEqual(["super_admin_users"]);
    await expect(
      runWithRequestAuthContext({ session: saSession }, () => requireAuth(["SUPER_ADMIN"])),
    ).rejects.toThrow("UNAUTHORIZED");
  });

  it("fails closed immediately when super_admin_users.isActive is false", async () => {
    dbState.superAdminRows = [{ isActive: false }];
    const saSession = {
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "deactivated@schoolmitra.com",
        schoolId: null,
      },
    };

    const session = await runWithRequestAuthContext({ session: saSession }, () =>
      getCachedSession(),
    );
    expect(session).toBeNull();
    await expect(
      runWithRequestAuthContext({ session: saSession }, () => requireAuth(["SUPER_ADMIN"])),
    ).rejects.toThrow("UNAUTHORIZED");
  });

  it("preserves school-user authentication path through users and user_roles", async () => {
    dbState.userRows = [{ isActive: true, sessionVersion: 1 }];
    dbState.userRoleRows = [{ id: "ur-1" }];
    const teacherSession = {
      user: {
        id: teacherId,
        schoolId: schoolAId,
        role: "TEACHER",
        email: "teacher@school.edu",
      },
    };

    const { session, ctx } = await runWithRequestAuthContext(
      { session: teacherSession },
      async () => ({
        session: await getCachedSession(),
        ctx: await requireAuth(["TEACHER"]),
      }),
    );
    expect(session).not.toBeNull();
    expect(queriedTables).toEqual(["users", "user_roles"]);
    expect(ctx.role).toBe("TEACHER");
    expect(ctx.schoolId).toBe(schoolAId);

    dbState.userRows = [{ isActive: false, sessionVersion: 1 }];
    await expect(
      runWithRequestAuthContext({ session: teacherSession }, () => getCachedSession()),
    ).resolves.toBeNull();
  });

  it("fails closed when database connection or query throws", async () => {
    dbState.throwOnSelect = true;
    const saSession = {
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "err@schoolmitra.com",
        schoolId: null,
      },
    };

    const session = await runWithRequestAuthContext({ session: saSession }, () =>
      getCachedSession(),
    );
    expect(session).toBeNull();
  });

  it("scopes active impersonation to SCHOOL_ADMIN on target school and blocks platform SUPER_ADMIN mutations", async () => {
    dbState.superAdminRows = [{ isActive: true }];
    const saSession = {
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
        schoolId: null,
      },
    };

    const token = signImpersonationToken({
      superAdminId: validAdminId,
      superAdminEmail: "superadmin@schoolmitra.com",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });

    await runWithRequestAuthContext(
      { session: saSession, rawImpersonationToken: token },
      async () => {
        const tenantCtx = await requireAuth(["SCHOOL_ADMIN"]);
        expect(tenantCtx.role).toBe("SCHOOL_ADMIN");
        expect(tenantCtx.schoolId).toBe(schoolAId);
        expect(tenantCtx.isImpersonating).toBe(true);
        expect(tenantCtx.impersonatedBySuperAdminId).toBe(validAdminId);

        const dualCtx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"]);
        expect(dualCtx.role).toBe("SCHOOL_ADMIN");
        expect(dualCtx.schoolId).toBe(schoolAId);

        await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow(/FORBIDDEN/);
      },
    );
  });

  it("rejects forged, expired, mismatched, and suspended-school impersonation cookies", async () => {
    dbState.superAdminRows = [{ isActive: true }];
    const saSession = {
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
        schoolId: null,
      },
    };

    await expect(
      runWithRequestAuthContext(
        { session: saSession, rawImpersonationToken: "forgedPayload.forgedSig" },
        () => requireAuth(["SCHOOL_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);

    await expect(
      runWithRequestAuthContext(
        { session: saSession, rawImpersonationToken: "forgedPayload.forgedSig" },
        () => requireAuth(["SUPER_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);

    const expiredToken = signImpersonationToken(
      {
        superAdminId: validAdminId,
        superAdminEmail: "superadmin@schoolmitra.com",
        schoolId: schoolAId,
        schoolName: "School A",
        role: "SCHOOL_ADMIN",
      },
      -5,
    );
    await expect(
      runWithRequestAuthContext(
        { session: saSession, rawImpersonationToken: expiredToken },
        () => requireAuth(["SCHOOL_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);

    const foreignToken = signImpersonationToken({
      superAdminId: otherAdminId,
      superAdminEmail: "other@schoolmitra.com",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });
    await expect(
      runWithRequestAuthContext(
        { session: saSession, rawImpersonationToken: foreignToken },
        () => requireAuth(["SCHOOL_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);

    const validToken = signImpersonationToken({
      superAdminId: validAdminId,
      superAdminEmail: "superadmin@schoolmitra.com",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });
    dbState.schoolRows = [
      { id: schoolAId, name: "School A", isActive: true, status: "SUSPENDED", deletedAt: null },
    ];
    await expect(
      runWithRequestAuthContext(
        { session: saSession, rawImpersonationToken: validToken },
        () => requireAuth(["SCHOOL_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);
  });

  it("rejects non-SUPER_ADMIN users carrying an sm_impersonation cookie", async () => {
    dbState.userRows = [{ isActive: true, sessionVersion: 1 }];
    dbState.userRoleRows = [{ id: "ur-1" }];
    const teacherSession = {
      user: {
        id: teacherId,
        schoolId: schoolAId,
        role: "TEACHER",
        email: "teacher@school.edu",
      },
    };

    const token = signImpersonationToken({
      superAdminId: teacherId,
      superAdminEmail: "teacher@school.edu",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });

    await expect(
      runWithRequestAuthContext(
        { session: teacherSession, rawImpersonationToken: token },
        () => requireAuth(["TEACHER"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);
    await expect(
      runWithRequestAuthContext(
        { session: teacherSession, rawImpersonationToken: token },
        () => requireAuth(["SCHOOL_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);
  });

  it("permits active SUPER_ADMIN without impersonation cookie and blocks deactivated SUPER_ADMIN carrying valid cookie", async () => {
    dbState.superAdminRows = [{ isActive: true }];
    const saSession = {
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
        schoolId: null,
      },
    };

    const platformCtx = await runWithRequestAuthContext({ session: saSession }, () =>
      requireAuth(["SUPER_ADMIN"]),
    );
    expect(platformCtx.role).toBe("SUPER_ADMIN");
    expect(platformCtx.isImpersonating).toBeUndefined();

    const token = signImpersonationToken({
      superAdminId: validAdminId,
      superAdminEmail: "superadmin@schoolmitra.com",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });
    dbState.superAdminRows = [{ isActive: false }];

    await expect(
      runWithRequestAuthContext(
        { session: saSession, rawImpersonationToken: token },
        () => requireAuth(["SCHOOL_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);
    await expect(
      runWithRequestAuthContext(
        { session: saSession, rawImpersonationToken: token },
        () => requireAuth(["SUPER_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);
  });

  it("rejects malformed cookies, deactivated/deleted target schools, and school roles reaching SUPER_ADMIN", async () => {
    dbState.superAdminRows = [{ isActive: true }];
    const saSession = {
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
        schoolId: null,
      },
    };

    await expect(
      runWithRequestAuthContext(
        { session: saSession, rawImpersonationToken: "single-segment-without-signature" },
        () => requireAuth(["SUPER_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);

    const validToken = signImpersonationToken({
      superAdminId: validAdminId,
      superAdminEmail: "superadmin@schoolmitra.com",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });

    dbState.schoolRows = [
      { id: schoolAId, name: "School A", isActive: false, status: "ACTIVE", deletedAt: null },
    ];
    await expect(
      runWithRequestAuthContext(
        { session: saSession, rawImpersonationToken: validToken },
        () => requireAuth(["SCHOOL_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);

    dbState.schoolRows = [
      { id: schoolAId, name: "School A", isActive: true, status: "ACTIVE", deletedAt: new Date() },
    ];
    await expect(
      runWithRequestAuthContext(
        { session: saSession, rawImpersonationToken: validToken },
        () => requireAuth(["SCHOOL_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);

    const schoolAdminSession = {
      user: {
        id: teacherId,
        schoolId: schoolAId,
        role: "SCHOOL_ADMIN",
        email: "principal@school.edu",
      },
    };
    dbState.userRows = [{ isActive: true, sessionVersion: 1 }];
    dbState.userRoleRows = [{ id: "ur-sa" }];
    await expect(
      runWithRequestAuthContext({ session: schoolAdminSession }, () =>
        requireAuth(["SUPER_ADMIN"]),
      ),
    ).rejects.toThrow(/FORBIDDEN/);
  });
});
