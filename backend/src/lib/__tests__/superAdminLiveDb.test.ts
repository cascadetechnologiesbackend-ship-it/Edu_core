import { describe, it, expect, vi, beforeEach } from "vitest";
import { db } from "@/db";
import { schools, superAdminUsers } from "@/db/schema";
import { eq } from "drizzle-orm";

const cookieMap = new Map<string, string>();
const mockAuth = vi.fn();

vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => {
      const value = cookieMap.get(name);
      return value !== undefined ? { name, value } : undefined;
    },
  }),
}));

vi.mock("@/lib/auth", () => ({
  auth: () => mockAuth(),
}));

import { signImpersonationToken } from "../impersonation";
import { getCachedSession, requireAuth } from "../serverAuth";

describe("Live PostgreSQL Super Admin Auth & Impersonation Integration (R0)", () => {
  let realSuperAdmin: { id: string; email: string } | null = null;
  let realActiveSchool: { id: string; name: string } | null = null;

  beforeEach(async () => {
    cookieMap.clear();
    mockAuth.mockReset();

    const [sa] = await db
      .select({ id: superAdminUsers.id, email: superAdminUsers.email })
      .from(superAdminUsers)
      .where(eq(superAdminUsers.isActive, true))
      .limit(1);
    realSuperAdmin = sa ?? null;

    const [sch] = await db
      .select({ id: schools.id, name: schools.name })
      .from(schools)
      .where(eq(schools.isActive, true))
      .limit(1);
    realActiveSchool = sch ?? null;
  });

  it("authenticates real super_admin_users row against PostgreSQL via withPlatformContext", async () => {
    if (!realSuperAdmin) return;

    mockAuth.mockResolvedValue({
      user: {
        id: realSuperAdmin.id,
        role: "SUPER_ADMIN",
        email: realSuperAdmin.email,
      },
    });

    const session = await getCachedSession();
    expect(session).not.toBeNull();
    expect(session?.user?.id).toBe(realSuperAdmin.id);

    const ctx = await requireAuth(["SUPER_ADMIN"]);
    expect(ctx.role).toBe("SUPER_ADMIN");
    expect(ctx.schoolId).toBeNull();
  });

  it("rejects unknown UUID against real super_admin_users table", async () => {
    mockAuth.mockResolvedValue({
      user: {
        id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        role: "SUPER_ADMIN",
        email: "nonexistent@schoolmitra.com",
      },
    });

    await expect(getCachedSession()).resolves.toBeNull();
    await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow("UNAUTHORIZED");
  });

  it("enforces live PostgreSQL impersonation boundary (allows tenant, blocks SUPER_ADMIN platform mutation, rejects expired)", async () => {
    if (!realSuperAdmin || !realActiveSchool) return;

    mockAuth.mockResolvedValue({
      user: {
        id: realSuperAdmin.id,
        role: "SUPER_ADMIN",
        email: realSuperAdmin.email,
      },
    });

    const validToken = signImpersonationToken({
      superAdminId: realSuperAdmin.id,
      superAdminEmail: realSuperAdmin.email,
      schoolId: realActiveSchool.id,
      schoolName: realActiveSchool.name,
      role: "SCHOOL_ADMIN",
    });
    cookieMap.set("sm_impersonation", validToken);

    const schoolCtx = await requireAuth(["SCHOOL_ADMIN"]);
    expect(schoolCtx.role).toBe("SCHOOL_ADMIN");
    expect(schoolCtx.schoolId).toBe(realActiveSchool.id);
    expect(schoolCtx.isImpersonating).toBe(true);

    // Platform mutation denied during impersonation
    await expect(requireAuth(["SUPER_ADMIN"])).rejects.toThrow(/FORBIDDEN/);

    // Forged / expired token rejected against real DB flow
    const expiredToken = signImpersonationToken(
      {
        superAdminId: realSuperAdmin.id,
        superAdminEmail: realSuperAdmin.email,
        schoolId: realActiveSchool.id,
        schoolName: realActiveSchool.name,
        role: "SCHOOL_ADMIN",
      },
      -1,
    );
    cookieMap.set("sm_impersonation", expiredToken);
    await expect(requireAuth(["SCHOOL_ADMIN"])).rejects.toThrow(/UNAUTHORIZED/);
  });
});
