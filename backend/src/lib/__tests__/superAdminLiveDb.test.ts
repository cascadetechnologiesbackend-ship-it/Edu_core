import { describe, it, expect, beforeEach } from "vitest";
import { db } from "@schoolmitra/database";
import { schools, superAdminUsers } from "@schoolmitra/database/schema";
import { eq } from "drizzle-orm";
import { signImpersonationToken } from "../impersonation";
import { getCachedSession, requireAuth, runWithRequestAuthContext } from "../serverAuth";

describe("Live PostgreSQL Super Admin Auth & Impersonation Integration (R0)", () => {
  let realSuperAdmin: { id: string; email: string } | null = null;
  let realActiveSchool: { id: string; name: string } | null = null;

  beforeEach(async () => {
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

    const sessionPayload = {
      user: {
        id: realSuperAdmin.id,
        role: "SUPER_ADMIN",
        email: realSuperAdmin.email,
        schoolId: null,
      },
    };

    const { session, ctx } = await runWithRequestAuthContext(
      { session: sessionPayload },
      async () => ({
        session: await getCachedSession(),
        ctx: await requireAuth(["SUPER_ADMIN"]),
      }),
    );

    expect(session).not.toBeNull();
    expect(session?.user?.id).toBe(realSuperAdmin.id);
    expect(ctx.role).toBe("SUPER_ADMIN");
    expect(ctx.schoolId).toBeNull();
  });

  it("rejects unknown UUID against real super_admin_users table", async () => {
    const unknownSession = {
      user: {
        id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        role: "SUPER_ADMIN",
        email: "nonexistent@schoolmitra.com",
        schoolId: null,
      },
    };

    await expect(
      runWithRequestAuthContext({ session: unknownSession }, () => getCachedSession()),
    ).resolves.toBeNull();
    await expect(
      runWithRequestAuthContext({ session: unknownSession }, () =>
        requireAuth(["SUPER_ADMIN"]),
      ),
    ).rejects.toThrow("UNAUTHORIZED");
  });

  it("enforces live PostgreSQL impersonation boundary (allows tenant, blocks SUPER_ADMIN platform mutation, rejects expired)", async () => {
    if (!realSuperAdmin || !realActiveSchool) return;

    const sessionPayload = {
      user: {
        id: realSuperAdmin.id,
        role: "SUPER_ADMIN",
        email: realSuperAdmin.email,
        schoolId: null,
      },
    };

    const validToken = signImpersonationToken({
      superAdminId: realSuperAdmin.id,
      superAdminEmail: realSuperAdmin.email,
      schoolId: realActiveSchool.id,
      schoolName: realActiveSchool.name,
      role: "SCHOOL_ADMIN",
    });

    const schoolCtx = await runWithRequestAuthContext(
      { session: sessionPayload, rawImpersonationToken: validToken },
      () => requireAuth(["SCHOOL_ADMIN"]),
    );
    expect(schoolCtx.role).toBe("SCHOOL_ADMIN");
    expect(schoolCtx.schoolId).toBe(realActiveSchool.id);
    expect(schoolCtx.isImpersonating).toBe(true);

    await expect(
      runWithRequestAuthContext(
        { session: sessionPayload, rawImpersonationToken: validToken },
        () => requireAuth(["SUPER_ADMIN"]),
      ),
    ).rejects.toThrow(/FORBIDDEN/);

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

    await expect(
      runWithRequestAuthContext(
        { session: sessionPayload, rawImpersonationToken: expiredToken },
        () => requireAuth(["SCHOOL_ADMIN"]),
      ),
    ).rejects.toThrow(/UNAUTHORIZED/);
  });
});
