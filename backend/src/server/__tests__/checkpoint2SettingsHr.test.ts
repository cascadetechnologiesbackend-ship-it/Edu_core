import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { buildBackendApp } from "../http";
import { signSessionToken } from "@/lib/auth/sessionToken";
import { withPlatformContext } from "@schoolmitra/database/tenant";
import { users, userRoles, roles, departments } from "@schoolmitra/database/schema";

interface TestActor {
  id: string;
  email: string;
  schoolId: string;
  role: string;
  sessionVersion: number;
}

describe("Checkpoint 2: Fastify Settings, Roles & HR RBAC + Isolation", () => {
  let app: FastifyInstance;
  let schoolAAdmin: TestActor | null = null;
  let schoolATeacher: TestActor | null = null;
  let schoolBUserId: string | null = null;
  let superAdminRoleInSchoolA: string | null = null;
  let teacherRoleInSchoolA: string | null = null;
  let schoolBId = "22222222-2222-4222-8222-222222222222";
  const createdDeptIds: Array<{ id: string; schoolId: string }> = [];

  beforeAll(async () => {
    app = await buildBackendApp();
    await app.ready();

    const adminRows = await withPlatformContext(async (tx) => {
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
            eq(roles.name, "SCHOOL_ADMIN"),
          ),
        )
        .limit(1);
    });

    const foundAdmin = adminRows[0];
    if (foundAdmin && foundAdmin.schoolId) {
      schoolAAdmin = {
        id: foundAdmin.id,
        email: foundAdmin.email,
        schoolId: foundAdmin.schoolId,
        role: foundAdmin.roleName,
        sessionVersion: foundAdmin.sessionVersion ?? 1,
      };

      const [teacherRows, roleRows, otherTenantUsers] = await withPlatformContext(
        async (tx) => {
          const tRows = await tx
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
                eq(users.schoolId, foundAdmin.schoolId!),
                eq(roles.name, "TEACHER"),
              ),
            )
            .limit(1);

          const rRows = await tx
            .select({ id: roles.id, name: roles.name })
            .from(roles)
            .where(eq(roles.schoolId, foundAdmin.schoolId!));

          const bRows = await tx
            .select({ id: users.id, schoolId: users.schoolId })
            .from(users)
            .where(
              and(
                isNotNull(users.schoolId),
                ne(users.schoolId, foundAdmin.schoolId!),
              ),
            )
            .limit(1);

          return [tRows, rRows, bRows] as const;
        },
      );

      if (teacherRows[0]?.schoolId) {
        schoolATeacher = {
          id: teacherRows[0].id,
          email: teacherRows[0].email,
          schoolId: teacherRows[0].schoolId,
          role: teacherRows[0].roleName,
          sessionVersion: teacherRows[0].sessionVersion ?? 1,
        };
      }

      superAdminRoleInSchoolA =
        roleRows.find((r) => r.name === "SUPER_ADMIN")?.id ?? null;
      teacherRoleInSchoolA =
        roleRows.find((r) => r.name === "TEACHER")?.id ?? null;

      if (otherTenantUsers[0]?.schoolId) {
        schoolBId = otherTenantUsers[0].schoolId;
        schoolBUserId = otherTenantUsers[0].id;
      }
    }
  });

  afterAll(async () => {
    for (const item of createdDeptIds) {
      await withPlatformContext(async (tx) => {
        await tx
          .delete(departments)
          .where(
            and(
              eq(departments.id, item.id),
              eq(departments.schoolId, item.schoolId),
            ),
          );
      }).catch(() => {});
    }
    await app.close();
  });

  it("rejects unauthenticated requests to Settings, Roles, HR, Export, and ECR routes with 401", async () => {
    const endpoints = [
      { method: "GET" as const, url: "/trpc/settings.roles.getAccess" },
      { method: "GET" as const, url: "/trpc/settings.schoolSetup.getProfile" },
      { method: "GET" as const, url: "/trpc/hr.departments.list" },
      { method: "GET" as const, url: "/api/settings/export-archive" },
      {
        method: "GET" as const,
        url: "/api/payroll/ecr?runId=11111111-1111-4111-8111-111111111111",
      },
    ];

    for (const ep of endpoints) {
      const res = await app.inject(ep);
      expect(res.statusCode).toBe(401);
    }
  });

  it("rejects non-admin TEACHER role with 403 FORBIDDEN across Settings, Roles, HR mutations, and Export/ECR REST routes", async () => {
    expect(schoolATeacher).not.toBeNull();
    const teacher = schoolATeacher!;
    const teacherToken = await signSessionToken({
      id: teacher.id,
      email: teacher.email,
      schoolId: teacher.schoolId,
      role: "TEACHER",
      sessionVersion: teacher.sessionVersion,
    });

    const roleAssignRes = await app.inject({
      method: "POST",
      url: "/trpc/settings.roles.assignUserRole",
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        json: {
          userId: teacher.id,
          roleId: teacherRoleInSchoolA || "11111111-1111-4111-8111-111111111111",
        },
      },
    });
    expect(roleAssignRes.statusCode).toBe(403);

    const deptCreateRes = await app.inject({
      method: "POST",
      url: "/trpc/hr.departments.create",
      headers: { authorization: `Bearer ${teacherToken}` },
      payload: {
        json: { name: "Unauthorized Teacher Dept" },
      },
    });
    expect(deptCreateRes.statusCode).toBe(403);

    const setupRes = await app.inject({
      method: "GET",
      url: "/trpc/settings.schoolSetup.getConfigurationHealth",
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(setupRes.statusCode).toBe(403);

    const exportRestRes = await app.inject({
      method: "GET",
      url: "/api/settings/export-archive",
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(exportRestRes.statusCode).toBe(403);

    const ecrRestRes = await app.inject({
      method: "GET",
      url: "/api/payroll/ecr?runId=11111111-1111-4111-8111-111111111111",
      headers: { authorization: `Bearer ${teacherToken}` },
    });
    expect(ecrRestRes.statusCode).toBe(403);
  });

  it("blocks SCHOOL_ADMIN privilege escalation (createRole, assigning SUPER_ADMIN, boardSwitch.execute) with 403 FORBIDDEN", async () => {
    expect(schoolAAdmin).not.toBeNull();
    const admin = schoolAAdmin!;
    const adminToken = await signSessionToken({
      id: admin.id,
      email: admin.email,
      schoolId: admin.schoolId,
      role: "SCHOOL_ADMIN",
      sessionVersion: admin.sessionVersion,
    });

    const createRoleRes = await app.inject({
      method: "POST",
      url: "/trpc/settings.roles.createRole",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        json: {
          name: "SUPER_ADMIN",
          displayName: "Escalated Super Admin",
        },
      },
    });
    expect(createRoleRes.statusCode).toBe(403);

    if (superAdminRoleInSchoolA && schoolATeacher) {
      const assignSuperRes = await app.inject({
        method: "POST",
        url: "/trpc/settings.roles.assignUserRole",
        headers: { authorization: `Bearer ${adminToken}` },
        payload: {
          json: {
            userId: schoolATeacher.id,
            roleId: superAdminRoleInSchoolA,
          },
        },
      });
      expect(assignSuperRes.statusCode).toBe(403);
    }

    const boardSwitchRes = await app.inject({
      method: "POST",
      url: "/trpc/settings.boardSwitch.execute",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        json: {
          targetAcademicYearId: "11111111-1111-4111-8111-111111111111",
          targetBoard: "ICSE",
        },
      },
    });
    expect(boardSwitchRes.statusCode).toBe(403);
  });

  it("enforces cross-tenant isolation on Settings Roles & HR even when School B IDs or x-tenant-id headers are passed", async () => {
    expect(schoolAAdmin).not.toBeNull();
    const admin = schoolAAdmin!;
    const adminToken = await signSessionToken({
      id: admin.id,
      email: admin.email,
      schoolId: admin.schoolId,
      role: "SCHOOL_ADMIN",
      sessionVersion: admin.sessionVersion,
    });

    // Attempting to access/assign role to School B user fails closed
    const crossTenantTargetUser =
      schoolBUserId || "33333333-3333-4333-8333-333333333333";

    const crossAssignRes = await app.inject({
      method: "POST",
      url: "/trpc/settings.roles.assignUserRole",
      headers: {
        authorization: `Bearer ${adminToken}`,
        "x-tenant-id": schoolBId,
      },
      payload: {
        json: {
          userId: crossTenantTargetUser,
          roleId: teacherRoleInSchoolA || "11111111-1111-4111-8111-111111111111",
        },
      },
    });
    expect(crossAssignRes.statusCode).toBe(200);
    const crossAssignBody = crossAssignRes.json();
    expect(crossAssignBody?.result?.data?.json?.success).toBe(false);
    expect(crossAssignBody?.result?.data?.json?.message).toContain(
      "User not found in this school",
    );

    const crossStaff360Res = await app.inject({
      method: "GET",
      url: `/trpc/hr.staff.get360?input=${encodeURIComponent(
        JSON.stringify({ json: { staffId: "44444444-4444-4444-8444-444444444444" } }),
      )}`,
      headers: {
        authorization: `Bearer ${adminToken}`,
        "x-tenant-id": schoolBId,
      },
    });
    expect(crossStaff360Res.statusCode).toBe(200);
    expect(crossStaff360Res.json()?.result?.data?.json?.success).toBe(false);
  });

  it("allows authenticated SCHOOL_ADMIN to read Settings/Roles/HR and complete an HR department write/delete round-trip", async () => {
    expect(schoolAAdmin).not.toBeNull();
    const admin = schoolAAdmin!;
    const adminToken = await signSessionToken({
      id: admin.id,
      email: admin.email,
      schoolId: admin.schoolId,
      role: "SCHOOL_ADMIN",
      sessionVersion: admin.sessionVersion,
    });

    const rolesRes = await app.inject({
      method: "GET",
      url: "/trpc/settings.roles.getAccess",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(rolesRes.statusCode).toBe(200);
    const rolesData = rolesRes.json()?.result?.data?.json;
    expect(rolesData?.success).toBe(true);
    expect(Array.isArray(rolesData?.roles)).toBe(true);
    // Non-SUPER_ADMIN never receives SUPER_ADMIN role in list
    expect(
      rolesData.roles.some((r: { name: string }) => r.name === "SUPER_ADMIN"),
    ).toBe(false);

    const uniqueName = `CP2 Smoke Dept ${Date.now()}`;
    const createDeptRes = await app.inject({
      method: "POST",
      url: "/trpc/hr.departments.create",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { json: { name: uniqueName } },
    });
    expect(createDeptRes.statusCode).toBe(200);
    const createDeptJson = createDeptRes.json()?.result?.data?.json;
    expect(createDeptJson?.success).toBe(true);
    const newDeptId = createDeptJson?.department?.id as string;
    expect(typeof newDeptId).toBe("string");
    createdDeptIds.push({ id: newDeptId, schoolId: admin.schoolId });

    const listDeptRes = await app.inject({
      method: "GET",
      url: "/trpc/hr.departments.list",
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(listDeptRes.statusCode).toBe(200);
    const depts = listDeptRes.json()?.result?.data?.json?.departments || [];
    expect(depts.some((d: { id: string }) => d.id === newDeptId)).toBe(true);

    const deleteDeptRes = await app.inject({
      method: "POST",
      url: "/trpc/hr.departments.delete",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { json: { departmentId: newDeptId } },
    });
    expect(deleteDeptRes.statusCode).toBe(200);
    expect(deleteDeptRes.json()?.result?.data?.json?.success).toBe(true);
  });
});
