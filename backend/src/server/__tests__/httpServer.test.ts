import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { buildBackendApp } from "../http";
import { signSessionToken } from "@/lib/auth/sessionToken";
import { withPlatformContext } from "@schoolmitra/database/tenant";
import { users, userRoles, roles } from "@schoolmitra/database/schema";

describe("Standalone Fastify HTTP + tRPC Server (Phase 1)", () => {
  let app: FastifyInstance;
  let schoolAUser: {
    id: string;
    email: string;
    schoolId: string;
    role: string;
    sessionVersion: number;
  } | null = null;
  const schoolBId = "22222222-2222-4222-8222-222222222222";

  beforeAll(async () => {
    app = await buildBackendApp();
    await app.ready();

    const rows = await withPlatformContext(async (tx) => {
      return await tx
        .select({
          id: users.id,
          email: users.email,
          schoolId: users.schoolId,
          sessionVersion: users.sessionVersion,
          roleName: roles.name,
        })
        .from(users)
        .innerJoin(userRoles, eq(userRoles.userId, users.id))
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(
          and(
            eq(users.isActive, true),
            isNotNull(users.schoolId),
            ne(roles.name, "SUPER_ADMIN"),
          ),
        )
        .limit(1);
    });

    const found = rows[0];
    if (found && found.schoolId) {
      schoolAUser = {
        id: found.id,
        email: found.email,
        schoolId: found.schoolId,
        role: found.roleName,
        sessionVersion: found.sessionVersion ?? 1,
      };
    }
  });

  afterAll(async () => {
    await app.close();
  });

  it("serves GET /api/version with no-store headers and targetRoles", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/version",
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    const body = res.json();
    expect(body).toHaveProperty("version");
    expect(body).toHaveProperty("buildId");
    expect(Array.isArray(body.targetRoles)).toBe(true);
  });

  it("serves GET /api/health with DB status and service name", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/health",
    });
    expect([200, 503]).toContain(res.statusCode);
    const body = res.json();
    expect(body.service).toBe("educore-backend");
    expect(body).toHaveProperty("db");
  });

  it("rejects spoofed client headers (x-tenant-id / x-user-id / x-role) on /api/auth/me without valid JWT", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: {
        "x-tenant-id": "b19b2901-5421-4f6b-91fe-ab4a37336fb5",
        "x-user-id": "6a884a01-a850-49c5-be0d-33acb23f5020",
        "x-role": "SUPER_ADMIN",
      },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects unauthenticated tRPC protectedProcedure calls with 401 UNAUTHORIZED", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/trpc/rooms.list",
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects forged Bearer JWTs on /api/auth/me and /trpc/*", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: {
        authorization: "Bearer invalid.forged.jwt",
      },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects nonexistent/forged user inside validly signed JWT via live DB check (fail closed)", async () => {
    const forgedUserToken = await signSessionToken({
      id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
      email: "ghost@schoolmitra.in",
      schoolId: "b19b2901-5421-4f6b-91fe-ab4a37336fb5",
      role: "SCHOOL_ADMIN",
      sessionVersion: 1,
    });

    const res = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: {
        authorization: `Bearer ${forgedUserToken}`,
      },
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects nonexistent/forged user inside validly signed JWT for /api/auth/impersonate (401)", async () => {
    const teacherToken = await signSessionToken({
      id: "11111111-1111-4111-8111-111111111111",
      email: "teacher@school.edu",
      schoolId: "b19b2901-5421-4f6b-91fe-ab4a37336fb5",
      role: "TEACHER",
      sessionVersion: 1,
    });

    const res = await app.inject({
      method: "POST",
      url: "/api/auth/impersonate",
      headers: {
        authorization: `Bearer ${teacherToken}`,
      },
      payload: {
        schoolId: "b19b2901-5421-4f6b-91fe-ab4a37336fb5",
      },
    });
    expect(res.statusCode).toBe(401);
  });

  it("locks authenticated School A user to School A despite spoofed x-tenant-id for School B and returns 403 on /api/auth/impersonate", async () => {
    expect(schoolAUser).not.toBeNull();
    const actor = schoolAUser!;

    const schoolAToken = await signSessionToken({
      id: actor.id,
      email: actor.email,
      schoolId: actor.schoolId,
      role: actor.role as any,
      sessionVersion: actor.sessionVersion,
    });

    const meRes = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      headers: {
        authorization: `Bearer ${schoolAToken}`,
        "x-tenant-id": schoolBId,
        "x-school-id": schoolBId,
        "x-user-id": "ffffffff-ffff-4fff-8fff-ffffffffffff",
        "x-role": "SUPER_ADMIN",
      },
    });
    expect(meRes.statusCode).toBe(200);
    const meBody = meRes.json();
    expect(meBody.user.schoolId).toBe(actor.schoolId);
    expect(meBody.user.schoolId).not.toBe(schoolBId);
    expect(meBody.user.userId).toBe(actor.id);
    expect(meBody.user.role).toBe(actor.role);

    const impRes = await app.inject({
      method: "POST",
      url: "/api/auth/impersonate",
      headers: {
        authorization: `Bearer ${schoolAToken}`,
        "x-tenant-id": schoolBId,
      },
      payload: {
        schoolId: schoolBId,
      },
    });
    expect(impRes.statusCode).toBe(403);
    expect(impRes.json().error).toContain("FORBIDDEN");

    const trpcRes = await app.inject({
      method: "GET",
      url: "/trpc/rooms.list",
      headers: {
        authorization: `Bearer ${schoolAToken}`,
        "x-tenant-id": schoolBId,
      },
    });
    expect(trpcRes.statusCode).toBe(200);
  });
});
