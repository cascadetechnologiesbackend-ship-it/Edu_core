/**
 * Route Guards & Role-Module Access Control Matrix (Backend)
 * Re-exports canonical ROLE_MODULE_ACCESS_MATRIX and canRoleAccessRoute derived from
 * @schoolmitra/validators/roleConfig (single source of truth).
 */

import {
  ROLE_MODULE_ACCESS_MATRIX,
  FULL_STUDENT_PROFILE_ALLOWED_ROLES,
  ADMIN_ROUTE_ROLES,
  canRoleAccessRoute,
  ROLE_CONFIGS,
  type UserRole,
} from "@schoolmitra/validators";

export {
  ROLE_MODULE_ACCESS_MATRIX,
  FULL_STUDENT_PROFILE_ALLOWED_ROLES,
  ADMIN_ROUTE_ROLES,
  canRoleAccessRoute,
};

export interface RouteAccessAuditRecord {
  route: string;
  actor: string;
  role: string;
  timestamp: string;
  allowed: boolean;
}

// In-memory audit trail for testing & runtime tracing
export const securityAuditLogs: RouteAccessAuditRecord[] = [];

/**
 * Persists an UNAUTHORIZED_ROUTE_ATTEMPT event to the append-only audit_logs table (GT-03 / OPEN-8).
 */
export async function persistUnauthorizedRouteAudit(params: {
  userId?: string | null | undefined;
  userEmail?: string | null | undefined;
  userRole?: string | null | undefined;
  schoolId?: string | null | undefined;
  pathname: string;
}): Promise<void> {
  try {
    const { db } = await import("@/db");
    const { auditLogs } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const now = new Date();

    const isUuid = (val?: string | null) =>
      typeof val === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

    const safeUserId = isUuid(params.userId)
      ? params.userId!
      : "00000000-0000-0000-0000-000000000000";
    let safeSchoolId = isUuid(params.schoolId)
      ? params.schoolId!
      : "00000000-0000-0000-0000-000000000000";

    if (
      safeSchoolId === "00000000-0000-0000-0000-000000000000" &&
      safeUserId !== "00000000-0000-0000-0000-000000000000"
    ) {
      try {
        const { users } = await import("@/db/schema");
        const [u] = await db
          .select({ schoolId: users.schoolId })
          .from(users)
          .where(eq(users.id, safeUserId))
          .limit(1);
        if (u?.schoolId) safeSchoolId = u.schoolId;
      } catch {}
    }

    await db.insert(auditLogs).values({
      userId: safeUserId,
      userEmail: params.userEmail || "anonymous@schoolmitra.internal",
      userRole: params.userRole || "UNKNOWN",
      schoolId: safeSchoolId,
      action: "READ",
      tableName: "routes",
      recordId: params.pathname,
      purposeId: "rbac_security_enforcement",
      ipAddress: "0.0.0.0",
      userAgent: "RouteGuard",
      metadata: {
        event: "UNAUTHORIZED_ROUTE_ATTEMPT",
        pathname: params.pathname,
        attemptedRole: params.userRole,
        timestamp: now.toISOString(),
      },
    });
  } catch (err) {
    if (process.env.NODE_ENV !== "test") {
      console.error("[SECURITY AUDIT] Failed to persist UNAUTHORIZED_ROUTE_ATTEMPT:", err);
    }
  }
}

/**
 * Asserts route access for a user and triggers UNAUTHORIZED_ROUTE_ATTEMPT logging on rejection.
 */
export function assertRouteAccess(
  role: string | undefined | null,
  pathname: string,
  user?: { id?: string; email?: string; schoolId?: string },
): { allowed: boolean; redirectUrl?: string } {
  const allowed = canRoleAccessRoute(role, pathname);

  const actor = user?.id || user?.email || "anonymous";
  const userRole = role || "UNKNOWN";

  if (!allowed) {
    const auditRecord: RouteAccessAuditRecord = {
      route: pathname,
      actor,
      role: userRole,
      timestamp: new Date().toISOString(),
      allowed: false,
    };
    securityAuditLogs.push(auditRecord);

    console.warn(
      `[SECURITY AUDIT] UNAUTHORIZED_ROUTE_ATTEMPT: route=${pathname} actor=${actor} role=${userRole} timestamp=${auditRecord.timestamp}`,
    );

    if (typeof window === "undefined") {
      persistUnauthorizedRouteAudit({
        userId: user?.id,
        userEmail: user?.email,
        userRole: userRole,
        schoolId: user?.schoolId,
        pathname,
      }).catch(() => {});
    }

    const redirectUrl =
      role && ROLE_CONFIGS[role as UserRole]
        ? ROLE_CONFIGS[role as UserRole].defaultDashboard
        : "/login";

    return {
      allowed: false,
      redirectUrl,
    };
  }

  return { allowed: true };
}
