import { describe, it, expect, vi, beforeEach } from "vitest";

const cookieMap = new Map<string, string>();

vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => {
      const value = cookieMap.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
  }),
}));

vi.mock("@/lib/auth", () => ({
  auth: vi.fn(),
}));

let dbState: {
  superAdminRows: Array<{ isActive: boolean }>;
  userRows: Array<{ isActive: boolean }>;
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
  const sym = Object.getOwnPropertySymbols(tbl || {}).find((s) => String(s).includes("OriginalName") || String(s).includes("Name"));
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

import { auth } from "@/lib/auth";
import { signImpersonationToken } from "../impersonation";
import { getCachedSession, requireAuth } from "../serverAuth";

describe("Super Admin Session Validation, Revocation & Impersonation Boundary (R0)", () => {
  const validAdminId = "a1111111-1111-4111-8111-111111111111";
  const otherAdminId = "b2222222-2222-4222-8222-222222222222";
  const schoolAId = "c1111111-1111-4111-8111-111111111111";
  const teacherId = "d3333333-3333-4333-8333-333333333333";

  beforeEach(() => {
    vi.clearAllMocks();
    cookieMap.clear();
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
    (auth as any).mockResolvedValue({
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
      },
    });
    dbState.superAdminRows = [{ isActive: true }];

    const session = await getCachedSession();
    expect(session).not.toBeNull();
    expect(session?.user?.role).toBe("SUPER_ADMIN");
    expect(queriedTables).toEqual(["super_admin_users"]);

    const ctx = await requireAuth(["SUPER_ADMIN"]);
    expect(ctx.userId).toBe(validAdminId);
    expect(ctx.role).toBe("SUPER_ADMIN");
    expect(ctx.schoolId).toBeNull();
  });

  it("never falls back to users when super_admin_users record is missing", async () => {
    (auth as any).mockResolvedValue({
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
      },
    });
    // Missing from super_admin_users even though users/user_roles contain active data
    dbState.superAdminRows = [];
    dbState.userRows = [{ isActive: true }];
    dbState.userRoleRows = [{ id: "role-1" }];

    const session = await getCachedSession();
    expect(session).toBeNull();
    expect(queriedTables).toEqual(["super_admin_users"]);
    await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow("UNAUTHORIZED");
  });

  it("fails closed immediately when super_admin_users.isActive is false", async () => {
    (auth as any).mockResolvedValue({
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "deactivated@schoolmitra.com",
      },
    });
    dbState.superAdminRows = [{ isActive: false }];

    const session = await getCachedSession();
    expect(session).toBeNull();
    await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow("UNAUTHORIZED");
  });

  it("preserves school-user authentication path through users and user_roles", async () => {
    (auth as any).mockResolvedValue({
      user: {
        id: teacherId,
        schoolId: schoolAId,
        role: "TEACHER",
        email: "teacher@school.edu",
      },
    });
    dbState.userRows = [{ isActive: true }];
    dbState.userRoleRows = [{ id: "ur-1" }];

    const session = await getCachedSession();
    expect(session).not.toBeNull();
    expect(queriedTables).toEqual(["users", "user_roles"]);

    const ctx = await requireAuth(["TEACHER"]);
    expect(ctx.role).toBe("TEACHER");
    expect(ctx.schoolId).toBe(schoolAId);

    // Revoked school user fails closed
    dbState.userRows = [{ isActive: false }];
    await expect(getCachedSession()).resolves.toBeNull();
  });

  it("fails closed when database connection or query throws", async () => {
    (auth as any).mockResolvedValue({
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "err@schoolmitra.com",
      },
    });
    dbState.throwOnSelect = true;

    const session = await getCachedSession();
    expect(session).toBeNull();
  });

  it("scopes active impersonation to SCHOOL_ADMIN on target school and blocks platform SUPER_ADMIN mutations", async () => {
    (auth as any).mockResolvedValue({
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
      },
    });
    dbState.superAdminRows = [{ isActive: true }];

    const token = signImpersonationToken({
      superAdminId: validAdminId,
      superAdminEmail: "superadmin@schoolmitra.com",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });
    cookieMap.set("sm_impersonation", token);

    const tenantCtx = await requireAuth(["SCHOOL_ADMIN"]);
    expect(tenantCtx.role).toBe("SCHOOL_ADMIN");
    expect(tenantCtx.schoolId).toBe(schoolAId);
    expect(tenantCtx.isImpersonating).toBe(true);
    expect(tenantCtx.impersonatedBySuperAdminId).toBe(validAdminId);

    // Dual-allowed route grants effective SCHOOL_ADMIN context
    const dualCtx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"]);
    expect(dualCtx.role).toBe("SCHOOL_ADMIN");
    expect(dualCtx.schoolId).toBe(schoolAId);

    // Platform-only mutation must be FORBIDDEN during active impersonation
    await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow(/FORBIDDEN/);
  });

  it("rejects forged, expired, mismatched, and suspended-school impersonation cookies", async () => {
    (auth as any).mockResolvedValue({
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
      },
    });
    dbState.superAdminRows = [{ isActive: true }];

    // 1. Forged cookie
    cookieMap.set("sm_impersonation", "forgedPayload.forgedSig");
    await expect(requireAuth(["SCHOOL_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);
    await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);

    // 2. Expired cookie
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
    cookieMap.set("sm_impersonation", expiredToken);
    await expect(requireAuth(["SCHOOL_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);
    await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);

    // 3. Mismatched superAdminId cookie
    const foreignToken = signImpersonationToken({
      superAdminId: otherAdminId,
      superAdminEmail: "other@schoolmitra.com",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });
    cookieMap.set("sm_impersonation", foreignToken);
    await expect(requireAuth(["SCHOOL_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);

    // 4. Suspended target school rejects impersonation
    const validToken = signImpersonationToken({
      superAdminId: validAdminId,
      superAdminEmail: "superadmin@schoolmitra.com",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });
    cookieMap.set("sm_impersonation", validToken);
    dbState.schoolRows = [
      { id: schoolAId, name: "School A", isActive: true, status: "SUSPENDED", deletedAt: null },
    ];
    await expect(requireAuth(["SCHOOL_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);
  });

  it("rejects non-SUPER_ADMIN users carrying an sm_impersonation cookie", async () => {
    (auth as any).mockResolvedValue({
      user: {
        id: teacherId,
        schoolId: schoolAId,
        role: "TEACHER",
        email: "teacher@school.edu",
      },
    });
    dbState.userRows = [{ isActive: true }];
    dbState.userRoleRows = [{ id: "ur-1" }];

    const token = signImpersonationToken({
      superAdminId: teacherId,
      superAdminEmail: "teacher@school.edu",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });
    cookieMap.set("sm_impersonation", token);

    await expect(requireAuth(["TEACHER"])).rejects.toThrow(/UNAUTHORIZED/);
    await expect(requireAuth(["SCHOOL_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);
  });

  it("permits active SUPER_ADMIN without impersonation cookie and blocks deactivated SUPER_ADMIN carrying valid cookie", async () => {
    (auth as any).mockResolvedValue({
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
      },
    });
    dbState.superAdminRows = [{ isActive: true }];

    const platformCtx = await requireAuth(["SUPER_ADMIN"]);
    expect(platformCtx.role).toBe("SUPER_ADMIN");
    expect(platformCtx.isImpersonating).toBeUndefined();

    // Even with a valid signed impersonation cookie, deactivated super_admin_users fails closed immediately
    const token = signImpersonationToken({
      superAdminId: validAdminId,
      superAdminEmail: "superadmin@schoolmitra.com",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });
    cookieMap.set("sm_impersonation", token);
    dbState.superAdminRows = [{ isActive: false }];

    await expect(requireAuth(["SCHOOL_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);
    await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);
  });

  it("rejects malformed cookies, deactivated/deleted target schools, and school roles reaching SUPER_ADMIN", async () => {
    (auth as any).mockResolvedValue({
      user: {
        id: validAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
      },
    });
    dbState.superAdminRows = [{ isActive: true }];

    // Malformed single-segment cookie
    cookieMap.set("sm_impersonation", "single-segment-without-signature");
    await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);

    const validToken = signImpersonationToken({
      superAdminId: validAdminId,
      superAdminEmail: "superadmin@schoolmitra.com",
      schoolId: schoolAId,
      schoolName: "School A",
      role: "SCHOOL_ADMIN",
    });
    cookieMap.set("sm_impersonation", validToken);

    // Inactive target school
    dbState.schoolRows = [
      { id: schoolAId, name: "School A", isActive: false, status: "ACTIVE", deletedAt: null },
    ];
    await expect(requireAuth(["SCHOOL_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);

    // Soft-deleted target school
    dbState.schoolRows = [
      { id: schoolAId, name: "School A", isActive: true, status: "ACTIVE", deletedAt: new Date() },
    ];
    await expect(requireAuth(["SCHOOL_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);

    // School admin without impersonation cookie cannot escalate to SUPER_ADMIN
    cookieMap.clear();
    (auth as any).mockResolvedValue({
      user: {
        id: teacherId,
        schoolId: schoolAId,
        role: "SCHOOL_ADMIN",
        email: "principal@school.edu",
      },
    });
    dbState.userRows = [{ isActive: true }];
    dbState.userRoleRows = [{ id: "ur-sa" }];
    await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow(/FORBIDDEN/);
  });
});
