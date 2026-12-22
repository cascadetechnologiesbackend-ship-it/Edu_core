import { describe, it, expect, vi, beforeEach } from "vitest";
import { SignJWT } from "jose";

const cookieRef = vi.hoisted(() => ({ token: "" as string | undefined }));

vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) =>
      name === "schoolmitra_session" && cookieRef.token
        ? { value: cookieRef.token }
        : undefined,
  }),
  headers: () => new Headers(),
}));

let dbRows: {
  superAdmin: Array<{ isActive: boolean }>;
  user: Array<{ mustChangePassword?: boolean; isActive: boolean; sessionVersion?: number }>;
  userRoles: Array<{ id: string }>;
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
      const resolveRows = () => {
        if (name === "super_admin_users") return dbRows.superAdmin;
        if (name === "user_roles") return dbRows.userRoles;
        return dbRows.user;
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
  })),
};

vi.mock("@/lib/tenant", () => ({
  withTenant: vi.fn(async (_schoolId, cb) => cb(mockTx)),
  withAuthContext: vi.fn(async (cb) => cb(mockTx)),
  withPlatformContext: vi.fn(async (cb) => cb(mockTx)),
}));

import { auth } from "../auth/index";

async function mintCookie(payload: Record<string, unknown>): Promise<string> {
  const secret =
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    "default-schoolmitra-auth-secret-key-32chars-min-len";
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(secret));
}

describe("Fastify Cookie Strangler Auth() Super Admin & User Synchronous Revocation (R0)", () => {
  const superAdminId = "a1111111-1111-4111-8111-111111111111";

  beforeEach(() => {
    vi.clearAllMocks();
    cookieRef.token = undefined;
    dbRows = {
      superAdmin: [],
      user: [],
      userRoles: [{ id: "ur-1" }],
    };
  });

  it("allows active super_admin_users under Fastify schoolmitra_session cookie", async () => {
    dbRows.superAdmin = [{ isActive: true }];
    cookieRef.token = await mintCookie({
      id: superAdminId,
      role: "SUPER_ADMIN",
      email: "superadmin@schoolmitra.com",
      schoolId: null,
    });

    const session = await auth();
    expect(session?.user?.id).toBe(superAdminId);
    expect(session?.user?.role).toBe("SUPER_ADMIN");
  });

  it("revokes deactivated super_admin_users immediately", async () => {
    dbRows.superAdmin = [{ isActive: false }];
    dbRows.user = [{ isActive: true }];
    cookieRef.token = await mintCookie({
      id: superAdminId,
      role: "SUPER_ADMIN",
      email: "superadmin@schoolmitra.com",
      schoolId: null,
    });

    const session = await auth();
    expect(session).toBeNull();
  });

  it("revokes tenant users whose sessionVersion is lower than DB sessionVersion", async () => {
    dbRows.user = [{ isActive: true, sessionVersion: 3, mustChangePassword: false }];
    cookieRef.token = await mintCookie({
      id: "u-1",
      role: "TEACHER",
      email: "teacher@school.edu",
      schoolId: "s-1",
      sessionVersion: 2,
    });

    const session = await auth();
    expect(session).toBeNull();
  });
});
