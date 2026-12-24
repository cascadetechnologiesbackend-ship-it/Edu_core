import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { Pool } from "pg";
import crypto from "crypto";
import { db } from "@schoolmitra/database";
import { auditLogs, platformAuditLogs, schools, users } from "@schoolmitra/database/schema";
import { and, desc, eq } from "drizzle-orm";
import {
  persistSecurityAuditEvent,
  logAuditEvent,
} from "../auditLogger";
import { assertRouteAccess, persistUnauthorizedRouteAudit } from "../routeGuards";
import { withTenant } from "../tenant";

const migrationDbUrl =
  process.env.MIGRATION_DATABASE_URL ||
  process.env.DATABASE_URL ||
  "postgresql://schoolmitra:schoolmitra_dev@127.0.0.1:5444/schoolmitra_erp";

const appDbUrl =
  process.env.APP_DATABASE_URL ||
  (process.env.DATABASE_URL && process.env.DATABASE_URL.includes("schoolmitra_app_login")
    ? process.env.DATABASE_URL
    : migrationDbUrl.replace(/\/\/[^:]+:[^@]+@/, "//schoolmitra_app_login:schoolmitra_app_secure@"));

describe("R1 Audit Log RLS Persistence & Fail-Closed Denial Behavior", () => {
  let appPool: Pool;
  let realSchoolId: string | null = null;
  let realUser: { id: string; email: string; schoolId: string } | null = null;
  const zeroUuid = "00000000-0000-0000-0000-000000000000";

  beforeAll(async () => {
    appPool = new Pool({ connectionString: appDbUrl });

    const [sch] = await db
      .select({ id: schools.id })
      .from(schools)
      .where(eq(schools.isActive, true))
      .limit(1);
    realSchoolId = sch?.id ?? null;

    if (realSchoolId) {
      const [u] = await withTenant(realSchoolId, async (tx) => {
        return await tx
          .select({ id: users.id, email: users.email, schoolId: users.schoolId })
          .from(users)
          .where(eq(users.schoolId, realSchoolId!))
          .limit(1);
      });
      if (u?.id && u.schoolId) {
        realUser = { id: u.id, email: u.email, schoolId: u.schoolId };
      }
    }
  });

  afterAll(async () => {
    await appPool.end();
  });

  it("preserves ENABLE + FORCE RLS on audit_logs (unverified direct insert as schoolmitra_app still fails with 42501)", async () => {
    if (!realSchoolId) return;

    const client = await appPool.connect();
    try {
      await expect(
        client.query(
          `INSERT INTO audit_logs (user_id, user_email, user_role, school_id, action, table_name, record_id, purpose_id, ip_address, user_agent, metadata)
           VALUES ($1, $2, $3, $4, 'READ', 'routes', '/unverified-probe', 'test', '0.0.0.0', 'probe', '{}'::jsonb)`,
          [crypto.randomUUID(), "probe@schoolmitra.internal", "TEACHER", realSchoolId],
        ),
      ).rejects.toThrow(/row-level security/i);
    } finally {
      client.release();
    }
  });

  it("persists tenant-scoped unauthorized route denials into audit_logs inside withTenant() without 42501", async () => {
    if (!realSchoolId) return;

    const actorId = crypto.randomUUID();
    const markerPath = `/r1-denied-route-${actorId}`;

    const target = await persistSecurityAuditEvent({
      event: "UNAUTHORIZED_ROUTE_ATTEMPT",
      action: "READ",
      tableName: "routes",
      recordId: markerPath,
      userId: actorId,
      userEmail: "teacher.probe@schoolmitra.internal",
      userRole: "TEACHER",
      schoolId: realSchoolId,
      ipAddress: "10.0.0.5",
      userAgent: "R1TestAgent",
      metadata: { reason: "ROLE_DENIED" },
    });

    expect(target).toBe("tenant");

    const rows = await withTenant(realSchoolId, async (tx) => {
      return await tx
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.schoolId, realSchoolId!), eq(auditLogs.recordId, markerPath)))
        .orderBy(desc(auditLogs.createdAt))
        .limit(1);
    });

    expect(rows.length).toBe(1);
    expect(rows[0]?.userId).toBe(actorId);
    expect(rows[0]?.userRole).toBe("TEACHER");
    expect(rows[0]?.schoolId).toBe(realSchoolId);
  });

  it("resolves user schoolId via withAuthContext when assertRouteAccess omits explicit schoolId", async () => {
    if (!realUser) return;

    const markerPath = `/hr/r1-resolved-${Date.now()}`;
    await persistUnauthorizedRouteAudit({
      userId: realUser.id,
      userEmail: realUser.email,
      userRole: "TEACHER",
      pathname: markerPath,
    });

    const rows = await withTenant(realUser.schoolId, async (tx) => {
      return await tx
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.schoolId, realUser!.schoolId), eq(auditLogs.recordId, markerPath)))
        .limit(1);
    });

    expect(rows.length).toBe(1);
    expect(rows[0]?.userId).toBe(realUser.id);
    expect(rows[0]?.schoolId).toBe(realUser.schoolId);
  });

  it("routes null-tenant, anonymous, and SUPER_ADMIN denial/failed-login events to platform_audit_logs (zero 0000... tenant rows)", async () => {
    const markerPath = `/r1-anon-probe-${Date.now()}`;

    const target = await persistSecurityAuditEvent({
      event: "FAILED_LOGIN",
      action: "FAILED_LOGIN",
      tableName: "super_admin_users",
      recordId: markerPath,
      purposeId: "auth_security",
      userId: null,
      userEmail: "unknown@attacker.internal",
      userRole: "UNKNOWN",
      schoolId: zeroUuid, // Attempted zero-UUID fallback must normalize to null -> platform_audit_logs
      ipAddress: "203.0.113.10",
      userAgent: "AttackProbe",
      metadata: { marker: markerPath },
    });

    expect(target).toBe("platform");

    const platformRows = await db
      .select({
        id: platformAuditLogs.id,
        action: platformAuditLogs.action,
        targetSchoolId: platformAuditLogs.targetSchoolId,
        metadata: platformAuditLogs.metadata,
      })
      .from(platformAuditLogs)
      .where(eq(platformAuditLogs.action, "FAILED_LOGIN"))
      .orderBy(desc(platformAuditLogs.createdAt))
      .limit(20);

    const matched = platformRows.find(
      (r) => (r.metadata as any)?.marker === markerPath,
    );
    expect(matched).toBeDefined();
    expect(matched?.action).toBe("FAILED_LOGIN");
    expect(matched?.targetSchoolId).toBeNull();
  });

  it("logAuditEvent writes safely via withTenant even when caller has no open tx", async () => {
    if (!realSchoolId) return;

    const recordId = `r1-logAudit-${crypto.randomUUID()}`;
    await logAuditEvent(
      { userId: crypto.randomUUID(), userRole: "SCHOOL_ADMIN", userEmail: "admin@school.edu" },
      {
        action: "WRITE",
        tableName: "students",
        recordId,
        purposeId: "student_update",
        schoolId: realSchoolId,
      },
    );

    const rows = await withTenant(realSchoolId, async (tx) => {
      return await tx
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.schoolId, realSchoolId!), eq(auditLogs.recordId, recordId)))
        .limit(1);
    });
    expect(rows.length).toBe(1);
  });

  it("denies unauthorized routes even if audit persistence rejects or fails", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = assertRouteAccess("TEACHER", "/hr", {
      id: "not-a-uuid",
      email: "teacher@school.edu",
      schoolId: "not-a-uuid",
    });
    expect(res.allowed).toBe(false);
    expect(res.redirectUrl).toBe("/teacher/dashboard");
    spy.mockRestore();
  });

  it("enforces ENABLE + FORCE RLS and tenant_isolation_fence on push_notification_logs (AG-03)", async () => {
    const rlsRes = await appPool.query<{
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `SELECT c.relrowsecurity, c.relforcerowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'push_notification_logs'`,
    );

    expect(rlsRes.rows[0]?.relrowsecurity).toBe(true);
    expect(rlsRes.rows[0]?.relforcerowsecurity).toBe(true);

    const policyRes = await appPool.query<{ policyname: string }>(
      `SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = 'push_notification_logs'`,
    );
    expect(policyRes.rows.some((r) => r.policyname === "tenant_isolation_fence")).toBe(true);

    // Unscoped connection without withTenant cannot see any tenant rows
    const unscopedRes = await appPool.query(
      `SELECT id FROM push_notification_logs LIMIT 5`,
    );
    expect(unscopedRes.rows).toHaveLength(0);
  });
});
