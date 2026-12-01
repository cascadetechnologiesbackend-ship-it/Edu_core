import { describe, it, expect, vi, beforeEach } from "vitest";

const capturedConfig = vi.hoisted(() => ({ current: null as any }));

vi.mock("next-auth", () => ({
  default: (cfg: any) => {
    capturedConfig.current = cfg;
    return {
      auth: vi.fn(),
      signIn: vi.fn(),
      signOut: vi.fn(),
      handlers: {},
    };
  },
}));

vi.mock("next-auth/providers/credentials", () => ({
  default: (cfg: any) => cfg,
}));

vi.mock("next/headers", () => ({
  cookies: () => ({ set: vi.fn(), get: vi.fn() }),
  headers: () => new Headers(),
}));

vi.mock("@/lib/demoGuardrails", () => ({
  isDemoEmail: vi.fn(() => false),
}));

let dbRows: {
  superAdmin: Array<{ isActive: boolean }>;
  user: Array<{ mustChangePassword?: boolean; isActive: boolean }>;
};

function getTableName(tbl: any): string {
  const sym = Object.getOwnPropertySymbols(tbl || {}).find(
    (s) => String(s).includes("OriginalName") || String(s).includes("Name"),
  );
  if (sym && typeof tbl[sym] === "string") return tbl[sym];
  return tbl?.[Symbol.for("drizzle:Name")] || tbl?._.name || "unknown";
}

const mockTx = {
  select: vi.fn(() => ({
    from: (table: any) => {
      const name = getTableName(table);
      const rows = name === "super_admin_users" ? dbRows.superAdmin : dbRows.user;
      return {
        where: () => ({
          limit: async () => rows,
        }),
      };
    },
  })),
};

vi.mock("@/lib/tenant", () => ({
  withTenant: vi.fn(async (_schoolId, cb) => cb(mockTx)),
  withAuthContext: vi.fn(async (cb) => cb(mockTx)),
  withPlatformContext: vi.fn(async (cb) => cb(mockTx)),
}));

import "../auth/index";

describe("NextAuth jwt() and session() Super Admin Synchronous Revocation (R0)", () => {
  const superAdminId = "a1111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    vi.clearAllMocks();
    dbRows = {
      superAdmin: [],
      user: [],
    };
  });

  it("allows active super_admin_users in both jwt() and session() without falling back to users", async () => {
    dbRows.superAdmin = [{ isActive: true }];
    const token = await capturedConfig.current.callbacks.jwt({
      token: {
        id: superAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
        schoolId: null,
      },
    });

    expect(token.id).toBe(superAdminId);
    expect(token.isDeactivated).toBeUndefined();

    const session = await capturedConfig.current.callbacks.session({
      session: { user: { id: superAdminId, role: "SUPER_ADMIN", email: "superadmin@schoolmitra.com" } },
      token,
    });
    expect(session?.user?.id).toBe(superAdminId);
  });

  it("revokes deactivated super_admin_users immediately in jwt() and session()", async () => {
    dbRows.superAdmin = [{ isActive: false }];
    dbRows.user = [{ isActive: true }]; // Must never mask deactivated superAdminUsers

    const token = await capturedConfig.current.callbacks.jwt({
      token: {
        id: superAdminId,
        role: "SUPER_ADMIN",
        email: "superadmin@schoolmitra.com",
        schoolId: null,
      },
    });

    expect(token.isDeactivated).toBe(true);
    expect(token.id).toBeUndefined();
    expect(token.role).toBeUndefined();

    const sessionFromDeactivatedToken = await capturedConfig.current.callbacks.session({
      session: { user: { id: superAdminId, role: "SUPER_ADMIN" } },
      token,
    });
    expect(sessionFromDeactivatedToken).toBeNull();

    // Direct session() invocation with a fresh unverified token also fails closed
    const directSession = await capturedConfig.current.callbacks.session({
      session: { user: { id: superAdminId, role: "SUPER_ADMIN" } },
      token: { id: superAdminId, role: "SUPER_ADMIN", schoolId: null },
    });
    expect(directSession).toBeNull();
  });

  it("revokes missing super_admin_users records immediately", async () => {
    dbRows.superAdmin = [];
    dbRows.user = [{ isActive: true }];

    const token = await capturedConfig.current.callbacks.jwt({
      token: {
        id: superAdminId,
        role: "SUPER_ADMIN",
        email: "missing@schoolmitra.com",
        schoolId: null,
      },
    });

    expect(token.isDeactivated).toBe(true);
  });
});
