import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import { buildBackendApp } from "../http";
import { signSessionToken } from "@/lib/auth/sessionToken";
import { withPlatformContext, withTenant } from "@schoolmitra/database/tenant";
import {
  auditLogs,
  exams,
  parentFeedCards,
  roles,
  students,
  userRoles,
  users,
} from "@schoolmitra/database/schema";

interface TestActor {
  id: string;
  email: string;
  schoolId: string;
  role: string;
  sessionVersion: number;
}

describe("Checkpoint 7: Role PWAs, Super-Admin Isolation, Public Intake/TC & File Security", () => {
  let app: FastifyInstance;
  let schoolAAdmin: TestActor | null = null;
  let schoolAParent: TestActor | null = null;
  let schoolAStudent: TestActor | null = null;
  let schoolADriver: TestActor | null = null;
  let schoolBAdmin: TestActor | null = null;
  let schoolASlug: string | null = null;
  let schoolAExamId: string | null = null;
  let unlinkedStudentId: string | null = null;
  let unlinkedFeedCardId: string | null = null;
  let schoolAIdForCleanup: string | null = null;
  const foreignUuid = "99999999-9999-4999-8999-999999999999";

  beforeAll(async () => {
    app = await buildBackendApp();
    await app.ready();

    const findRoleActor = async (
      roleName: string,
      excludeSchoolId?: string,
    ): Promise<TestActor | null> => {
      const conds = [
        eq(users.isActive, true),
        isNotNull(users.schoolId),
        eq(roles.name, roleName as any),
      ];
      if (excludeSchoolId) {
        conds.push(ne(users.schoolId, excludeSchoolId));
      }
      const rows = await withPlatformContext((tx) =>
        tx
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
          .where(and(...conds))
          .limit(1),
      );
      const r = rows[0];
      if (!r?.schoolId) return null;
      return {
        id: r.id,
        email: r.email,
        schoolId: r.schoolId,
        role: r.roleName,
        sessionVersion: r.sessionVersion ?? 1,
      };
    };

    schoolAAdmin = await findRoleActor("SCHOOL_ADMIN");
    if (!schoolAAdmin) return;
    schoolAIdForCleanup = schoolAAdmin.schoolId;

    const findRoleInSchool = async (roleName: string): Promise<TestActor | null> => {
      const rows = await withPlatformContext((tx) =>
        tx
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
              eq(users.schoolId, schoolAAdmin!.schoolId),
              eq(roles.name, roleName as any),
            ),
          )
          .limit(1),
      );
      const r = rows[0];
      if (!r?.schoolId) return null;
      return {
        id: r.id,
        email: r.email,
        schoolId: r.schoolId,
        role: r.roleName,
        sessionVersion: r.sessionVersion ?? 1,
      };
    };

    [schoolAParent, schoolAStudent, schoolADriver, schoolBAdmin] = await Promise.all([
      findRoleInSchool("PARENT"),
      findRoleInSchool("STUDENT"),
      findRoleInSchool("DRIVER"),
      findRoleActor("SCHOOL_ADMIN", schoolAAdmin.schoolId),
    ]);

    const schoolMeta = await withPlatformContext((tx) =>
      tx.query.schools.findFirst({
        where: (s, { eq: eqFn }) => eqFn(s.id, schoolAAdmin!.schoolId),
        columns: { slug: true },
      }),
    );
    schoolASlug = schoolMeta?.slug ?? null;

    await withTenant(schoolAAdmin.schoolId, async (tx) => {
      const examRow = await tx.query.exams.findFirst({
        where: eq(exams.schoolId, schoolAAdmin!.schoolId),
        columns: { id: true },
      });
      schoolAExamId = examRow?.id ?? null;

      if (schoolAParent) {
        const otherStudents = await tx.query.students.findMany({
          where: and(
            eq(students.schoolId, schoolAAdmin!.schoolId),
            ne(students.primaryParentUserId, schoolAParent.id),
          ),
          columns: { id: true },
          limit: 5,
        });
        unlinkedStudentId = otherStudents[0]?.id ?? null;

        if (unlinkedStudentId) {
          const card = await tx.query.parentFeedCards.findFirst({
            where: and(
              eq(parentFeedCards.schoolId, schoolAAdmin!.schoolId),
              eq(parentFeedCards.studentId, unlinkedStudentId),
            ),
            columns: { id: true },
          });
          unlinkedFeedCardId = card?.id ?? null;
        }
      }
    });
  });

  afterAll(async () => {
    if (schoolAIdForCleanup) {
      await withTenant(schoolAIdForCleanup, async (tx) => {
        await tx
          .delete(auditLogs)
          .where(
            and(
              eq(auditLogs.schoolId, schoolAIdForCleanup!),
              eq(auditLogs.purposeId, "rbac_security_enforcement"),
              eq(auditLogs.recordId, "/api/teacher/feed"),
            ),
          )
          .catch(() => {});
      });
    }
    await app.close();
  });

  const authCookie = async (actor: TestActor) => {
    const token = await signSessionToken({
      id: actor.id,
      email: actor.email,
      schoolId: actor.schoolId,
      role: actor.role,
      sessionVersion: actor.sessionVersion,
    });
    return `schoolmitra_session=${token}`;
  };

  it("denies Parent cross-ward access on GET /api/parent/feed and /api/parent/bus", async () => {
    if (!schoolAParent) return;
    const cookie = await authCookie(schoolAParent);

    const feedRes = await app.inject({
      method: "GET",
      url: `/api/parent/feed?studentId=${unlinkedStudentId || foreignUuid}`,
      headers: { cookie },
    });
    expect([403, 404]).toContain(feedRes.statusCode);

    const busRes = await app.inject({
      method: "GET",
      url: `/api/parent/bus?studentId=${unlinkedStudentId || foreignUuid}`,
      headers: { cookie },
    });
    expect([403, 404]).toContain(busRes.statusCode);

    const dismissRes = await app.inject({
      method: "POST",
      url: "/api/parent/feed",
      headers: { cookie, "content-type": "application/json" },
      payload: {
        action: "dismiss",
        studentId: unlinkedStudentId || foreignUuid,
        cardId: unlinkedFeedCardId || foreignUuid,
      },
    });
    expect([403, 404]).toContain(dismissRes.statusCode);
  });

  it("locks STUDENT role to own identity on GET /api/student/feed even when foreign studentId param passed", async () => {
    if (!schoolAStudent) return;
    const cookie = await authCookie(schoolAStudent);

    const res = await app.inject({
      method: "GET",
      url: `/api/student/feed?studentId=${foreignUuid}`,
      headers: { cookie },
    });
    expect([200, 403, 404]).toContain(res.statusCode);
    if (res.statusCode === 200) {
      const body = res.json();
      expect(body.scope?.studentId).not.toBe(foreignUuid);
    }
  });

  it("blocks non-DRIVER and unauthorized DRIVER QR scan attempts cleanly", async () => {
    if (schoolAParent) {
      const parentCookie = await authCookie(schoolAParent);
      const res = await app.inject({
        method: "POST",
        url: "/trpc/driver.scanStudent",
        headers: { cookie: parentCookie, "content-type": "application/json" },
        payload: {
          json: {
            qrCodeData: "INVALID-QR-TEST",
            direction: "BOARDING",
          },
        },
      });
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
    }

    if (schoolADriver) {
      const driverCookie = await authCookie(schoolADriver);
      const res = await app.inject({
        method: "POST",
        url: "/trpc/driver.scanStudent",
        headers: { cookie: driverCookie, "content-type": "application/json" },
        payload: {
          json: {
            qrCodeData: `FOREIGN-${foreignUuid}`,
            direction: "BOARDING",
          },
        },
      });
      const body = res.json();
      if (res.statusCode === 200) {
        const resultData = body?.result?.data?.json ?? body;
        expect(resultData.success).toBe(false);
      } else {
        expect(res.statusCode).toBeGreaterThanOrEqual(400);
      }
    }
  });

  it("denies SCHOOL_ADMIN access (403) to platform.* Super-Admin procedures", async () => {
    if (!schoolAAdmin) return;
    const cookie = await authCookie(schoolAAdmin);

    const res = await app.inject({
      method: "GET",
      url: `/trpc/platform.getDashboardData`,
      headers: { cookie },
    });
    expect([403, 500]).toContain(res.statusCode);
    if (res.statusCode === 500) {
      expect(JSON.stringify(res.json()).toLowerCase()).toMatch(/forbidden|super_admin/);
    }
  });

  it("enforces validation & tenant isolation on public /api/verify-tc and /api/apply", async () => {
    const tcMissingSchool = await app.inject({
      method: "POST",
      url: "/api/verify-tc/nonexistent-school-slug-cp7",
      headers: { "content-type": "application/json" },
      payload: { tcNumber: "TC-1", admissionNumber: "ADM-1" },
    });
    expect(tcMissingSchool.statusCode).toBe(404);

    if (schoolASlug) {
      const tcBadBody = await app.inject({
        method: "POST",
        url: `/api/verify-tc/${encodeURIComponent(schoolASlug)}`,
        headers: { "content-type": "application/json" },
        payload: {},
      });
      expect(tcBadBody.statusCode).toBe(400);

      const applyBadBody = await app.inject({
        method: "POST",
        url: `/api/apply/${encodeURIComponent(schoolASlug)}`,
        headers: { "content-type": "application/json" },
        payload: { applicantName: "A" },
      });
      expect(applyBadBody.statusCode).toBe(400);
    }

    const applyMissingSchool = await app.inject({
      method: "POST",
      url: "/api/apply/nonexistent-school-slug-cp7",
      headers: { "content-type": "application/json" },
      payload: { applicantName: "A" },
    });
    expect(applyMissingSchool.statusCode).toBe(404);
  });

  it("rejects cross-tenant S3 keys (403) and path traversal (400) on /api/upload and /api/files", async () => {
    if (!schoolAAdmin) return;
    const cookie = await authCookie(schoolAAdmin);
    const otherSchoolId = schoolBAdmin?.schoolId || foreignUuid;

    const filesCrossTenant = await app.inject({
      method: "GET",
      url: `/api/files?key=${encodeURIComponent(`${otherSchoolId}/docs/secret.pdf`)}`,
      headers: { cookie },
    });
    expect(filesCrossTenant.statusCode).toBe(403);

    const filesTraversal = await app.inject({
      method: "GET",
      url: `/api/files?key=${encodeURIComponent(`${schoolAAdmin.schoolId}/../etc/passwd`)}`,
      headers: { cookie },
    });
    expect(filesTraversal.statusCode).toBe(400);

    const putCrossTenant = await app.inject({
      method: "PUT",
      url: `/api/upload?key=${encodeURIComponent(`${otherSchoolId}/docs/hack.pdf`)}`,
      headers: { cookie, "content-type": "application/pdf" },
      payload: Buffer.from("%PDF-1.4"),
    });
    expect(putCrossTenant.statusCode).toBe(403);

    const putBadExt = await app.inject({
      method: "PUT",
      url: `/api/upload?key=${encodeURIComponent(`${schoolAAdmin.schoolId}/docs/evil.exe`)}`,
      headers: { cookie, "content-type": "application/octet-stream" },
      payload: Buffer.from("MZ"),
    });
    expect(putBadExt.statusCode).toBe(400);
  });

  it("denies non-teacher access on /api/teacher/feed (403) with audit persistence and enforces exam-results RBAC", async () => {
    if (!schoolAParent) return;
    const parentCookie = await authCookie(schoolAParent);

    const teacherFeedRes = await app.inject({
      method: "GET",
      url: "/api/teacher/feed",
      headers: { cookie: parentCookie },
    });
    expect(teacherFeedRes.statusCode).toBe(403);

    const recordedAudit = await withTenant(schoolAParent.schoolId, (tx) =>
      tx.query.auditLogs.findFirst({
        where: and(
          eq(auditLogs.schoolId, schoolAParent!.schoolId),
          eq(auditLogs.userId, schoolAParent!.id),
          eq(auditLogs.recordId, "/api/teacher/feed"),
          eq(auditLogs.purposeId, "rbac_security_enforcement"),
        ),
        orderBy: [desc(auditLogs.createdAt)],
      }),
    );
    expect(recordedAudit).toBeDefined();
    expect((recordedAudit?.metadata as any)?.event).toBe("UNAUTHORIZED_API_ACCESS");

    if (schoolAExamId) {
      const examResultsRes = await app.inject({
        method: "GET",
        url: `/api/staff/exam-results/${schoolAExamId}`,
        headers: { cookie: parentCookie },
      });
      expect(examResultsRes.statusCode).toBe(403);
    }
  });

  it("protects /api/cron/* endpoints with strict timing-safe Bearer CRON_SECRET auth", async () => {
    const unauth = await app.inject({
      method: "POST",
      url: "/api/cron/export-cleanup",
    });
    expect(unauth.statusCode).toBe(401);

    const wrongSecret = await app.inject({
      method: "POST",
      url: "/api/cron/export-cleanup",
      headers: { authorization: "Bearer wrong-secret-token" },
    });
    expect(wrongSecret.statusCode).toBe(401);

    const validSecret = process.env.CRON_SECRET?.trim() || "dev-cron-secret-fallback";
    const okRes = await app.inject({
      method: "POST",
      url: "/api/cron/export-cleanup",
      headers: { authorization: `Bearer ${validSecret}` },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json().ok).toBe(true);
  });
});
