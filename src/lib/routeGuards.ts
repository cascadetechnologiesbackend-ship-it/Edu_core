/**
 * Route Guards & Role-Module Access Control Matrix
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
 * Persists an UNAUTHORIZED_ROUTE_ATTEMPT event via RLS-safe security audit persistence:
 * tenant-scoped events enter audit_logs via withTenant(), null-tenant/anonymous events
 * enter append-only platform_audit_logs (never fake 0000... school rows).
 */
export async function persistUnauthorizedRouteAudit(params: {
  userId?: string | null | undefined;
  userEmail?: string | null | undefined;
  userRole?: string | null | undefined;
  schoolId?: string | null | undefined;
  pathname: string;
}): Promise<void> {
  try {
    const { getClientRequestContext } = await import("./requestContext");
    const reqCtx = getClientRequestContext();
    const { persistSecurityAuditEvent } = await import("@/lib/auditLogger");

    await persistSecurityAuditEvent({
      event: "UNAUTHORIZED_ROUTE_ATTEMPT",
      action: "READ",
      tableName: "routes",
      recordId: params.pathname,
      purposeId: "rbac_security_enforcement",
      userId: params.userId,
      userEmail: params.userEmail,
      userRole: params.userRole || "UNKNOWN",
      schoolId: params.schoolId,
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      metadata: {
        pathname: params.pathname,
        attemptedRole: params.userRole || "UNKNOWN",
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
  user?: {
    id?: string | null | undefined;
    email?: string | null | undefined;
    schoolId?: string | null | undefined;
  },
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

    if (typeof (globalThis as { window?: unknown }).window === "undefined") {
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
