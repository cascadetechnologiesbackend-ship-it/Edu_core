import { auth } from "@/lib/auth";
import { db } from "@/db";
import { schools, users, userRoles, roles, superAdminUsers } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import type { Role } from "@schoolmitra/validators";
import { cache as reactCache } from "react";

const safeCache = typeof reactCache === "function" ? reactCache : <T extends (...args: any[]) => any>(fn: T): T => fn;

// ─── Server Action Auth Context ───────────────────────────────────────────────
// ALWAYS use requireAuth() at the top of every server action.
// NEVER use db.query.schools.findFirst() without a WHERE clause.

export interface AuthContext {
  userId: string;
  schoolId: string | null; // null only for SUPER_ADMIN platform actions
  role: Role;
  email: string;
  isImpersonating?: boolean;
  impersonatedBySuperAdminId?: string;
}

export interface VerifiedImpersonationState {
  isImpersonating: true;
  schoolId: string;
  schoolName: string;
  role: "SCHOOL_ADMIN";
  superAdminId: string;
  superAdminEmail: string;
  exp: number;
}

import { withTenant, withAuthContext, withPlatformContext } from "./tenant";
import { verifyImpersonationToken } from "./impersonation";

// Zero-arg cached session fetcher ensures 100% deduplication per RSC request
// and enforces live account active status and role verification for ALL users including SUPER_ADMIN (S6-T2, Phase 02)
export const getCachedSession = safeCache(async () => {
  const session = await auth();
  if (!session?.user?.id) {
    return null;
  }

  const isSuperAdmin = session.user.role === "SUPER_ADMIN";
  const schoolId = (session.user as { schoolId?: string | null }).schoolId;

  const runInContext = async (cb: (tx: any) => Promise<any>) => {
    if (schoolId && !isSuperAdmin) {
      return await withTenant(schoolId, cb);
    }
    // Platform context for SUPER_ADMIN or non-tenant system queries
    return await withPlatformContext(cb);
  };

  try {
    const { userActive, hasRole } = await runInContext(async (tx) => {
      const client = tx || db;

      // Authoritative source for SUPER_ADMIN is super_admin_users (strictly no fallback to users)
      if (isSuperAdmin) {
        const [superAdmin] = await client
          .select({ isActive: superAdminUsers.isActive })
          .from(superAdminUsers)
          .where(eq(superAdminUsers.id, session.user.id))
          .limit(1);

        const active = Boolean(superAdmin && superAdmin.isActive);
        return { userActive: active, hasRole: active };
      }

      const [u] = await client
        .select({ isActive: users.isActive })
        .from(users)
        .where(eq(users.id, session.user.id))
        .limit(1);

      if (!u || !u.isActive) {
        return { userActive: false, hasRole: false };
      }

      // Check whether user still possesses their session role
      const roleRows = await client
        .select({ id: userRoles.id })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(
          and(
            eq(userRoles.userId, session.user.id),
            eq(roles.name, session.user.role as any),
          ),
        )
        .limit(1);

      return { userActive: true, hasRole: roleRows.length > 0 };
    });

    if (!userActive || !hasRole) {
      return null;
    }
  } catch (err) {
    console.error("getCachedSession: user active/role status check failed - failing closed", err);
    return null;
  }

  return session;
});

/**
 * Validates an sm_impersonation token against the authenticated session user
 * and verifies that the target school exists and is active.
 */
export async function validateImpersonationTokenForUser(
  rawToken: string | undefined | null,
  sessionUser: { id: string; role: string },
): Promise<
  | { status: "none" }
  | { status: "active"; state: VerifiedImpersonationState }
  | { status: "invalid"; reason: string }
> {
  if (!rawToken) {
    return { status: "none" };
  }

  if (sessionUser.role !== "SUPER_ADMIN") {
    return {
      status: "invalid",
      reason: "Impersonation tokens are restricted to Super Admin sessions.",
    };
  }

  const impData = verifyImpersonationToken(rawToken);
  if (!impData) {
    return {
      status: "invalid",
      reason: "Invalid or expired impersonation session.",
    };
  }

  if (impData.superAdminId !== sessionUser.id) {
    return {
      status: "invalid",
      reason: "Impersonation token does not match authenticated Super Admin.",
    };
  }

  try {
    const targetSchools = await withPlatformContext(async (tx) => {
      const client = tx || db;
      return await client
        .select({
          id: schools.id,
          name: schools.name,
          isActive: schools.isActive,
          status: schools.status,
          deletedAt: schools.deletedAt,
        })
        .from(schools)
        .where(eq(schools.id, impData.schoolId))
        .limit(1);
    });

    const targetSchool = Array.isArray(targetSchools) ? targetSchools[0] : null;
    if (
      !targetSchool ||
      !targetSchool.isActive ||
      targetSchool.deletedAt != null ||
      (targetSchool.status && targetSchool.status !== "ACTIVE")
    ) {
      return {
        status: "invalid",
        reason: "Target school is missing, suspended, or archived.",
      };
    }

    return {
      status: "active",
      state: {
        isImpersonating: true,
        schoolId: targetSchool.id,
        schoolName: targetSchool.name || impData.schoolName,
        role: "SCHOOL_ADMIN",
        superAdminId: impData.superAdminId,
        superAdminEmail: impData.superAdminEmail,
        exp: impData.exp,
      },
    };
  } catch {
    return {
      status: "invalid",
      reason: "Failed to validate target school for impersonation.",
    };
  }
}

async function readImpersonationCookie(): Promise<string | undefined> {
  try {
    const { cookies } = await import("next/headers");
    return cookies().get("sm_impersonation")?.value;
  } catch {
    return undefined;
  }
}

import { getCachedSchool, invalidateSchoolCache } from "./schoolCache";

export { invalidateSchoolCache };

/**
 * Validates the session and (optionally) enforces an allowed-roles list.
 * Wrapped in React cache() and uses getCachedSession() — auth() is called
 * at most ONCE per request regardless of caller count.
 *
 * @throws "UNAUTHORIZED" if not logged in or impersonation token is invalid/expired
 * @throws "FORBIDDEN: ..." if role not in allowedRoles or platform mutation attempted while impersonating
 */
export async function requireAuth(
  allowedRoles?: readonly Role[],
): Promise<AuthContext> {
  const session = await getCachedSession();

  if (!session?.user?.id) {
    throw new Error("UNAUTHORIZED");
  }

  const role = session.user.role as Role;
  let schoolId = (session.user as { schoolId?: string | null }).schoolId ?? null;
  let effectiveRole = role;
  let isImpersonating = false;

  const rawImpCookie = await readImpersonationCookie();
  if (rawImpCookie) {
    const impCheck = await validateImpersonationTokenForUser(rawImpCookie, {
      id: session.user.id,
      role,
    });
    if (impCheck.status === "invalid") {
      throw new Error(`UNAUTHORIZED: ${impCheck.reason}`);
    }
    if (impCheck.status === "active") {
      schoolId = impCheck.state.schoolId;
      effectiveRole = "SCHOOL_ADMIN" as Role;
      isImpersonating = true;
    }
  }

  // If role enforcement is active:
  if (allowedRoles && allowedRoles.length > 0) {
    // 1. Direct match with effectiveRole (e.g. SCHOOL_ADMIN when impersonating, or normal role)
    if (allowedRoles.includes(effectiveRole)) {
      return {
        userId: session.user.id,
        schoolId,
        role: effectiveRole,
        email: session.user.email ?? "",
        ...(isImpersonating
          ? { isImpersonating: true, impersonatedBySuperAdminId: session.user.id }
          : {}),
      };
    }

    // 2. Platform SUPER_ADMIN authority is strictly denied while actively impersonating a tenant school
    if (isImpersonating && allowedRoles.includes("SUPER_ADMIN")) {
      throw new Error(
        "FORBIDDEN: Platform SUPER_ADMIN actions are blocked while impersonating a school. Exit impersonation first.",
      );
    }

    // 3. Non-impersonated SUPER_ADMIN platform access
    if (!isImpersonating && role === "SUPER_ADMIN" && allowedRoles.includes("SUPER_ADMIN")) {
      return {
        userId: session.user.id,
        schoolId: schoolId ?? null,
        role: "SUPER_ADMIN",
        email: session.user.email ?? "",
      };
    }

    // 4. Otherwise forbid
    throw new Error(
      `FORBIDDEN: requires roles [${allowedRoles.join(", ")}], got ${effectiveRole}`,
    );
  }

  return {
    userId: session.user.id,
    schoolId,
    role: effectiveRole,
    email: session.user.email ?? "",
    ...(isImpersonating
      ? { isImpersonating: true, impersonatedBySuperAdminId: session.user.id }
      : {}),
  };
}

/**
 * Resolves the active school record using the session's schoolId (tenant-scoped).
 * Cached with a 60s in-memory TTL so multi-module clicks avoid redundant roundtrips.
 *
 * @throws Error if schoolId is missing or school is not found / not active
 */
export const requireSchool = safeCache(async function requireSchoolImpl(
  ctx: AuthContext,
) {
  let schoolId = ctx.schoolId;

  if (!schoolId && ctx.role === "SUPER_ADMIN") {
    // Check sm_impersonation cookie ONLY with matching superAdminId & active school (never fallback to arbitrary school)
    const rawImpCookie = await readImpersonationCookie();
    if (rawImpCookie) {
      const impCheck = await validateImpersonationTokenForUser(rawImpCookie, {
        id: ctx.userId,
        role: ctx.role,
      });
      if (impCheck.status === "invalid") {
        throw new Error(`UNAUTHORIZED: ${impCheck.reason}`);
      }
      if (impCheck.status === "active") {
        schoolId = impCheck.state.schoolId;
      }
    }
  }

  if (!schoolId) {
    throw new Error(
      "UNAUTHORIZED: no school context. SUPER_ADMIN must use platform-level actions.",
    );
  }

  const now = Date.now();
  const school = await getCachedSchool(schoolId);

  if (!school || school.deletedAt != null) {
    throw new Error(`School not found for id: ${schoolId}`);
  }

  if (!school.isActive || (school.status && school.status !== "ACTIVE")) {
    throw new Error("School account is suspended. Contact your platform administrator.");
  }

  if (school.subscriptionExpiresAt && new Date(school.subscriptionExpiresAt).getTime() < now) {
    throw new Error(
      "School subscription has expired. Please renew your subscription to continue accessing the portal.",
    );
  }

  return school;
});

/**
 * Convenience wrapper for server actions that return { success, message }.
 * Returns a standardised error object instead of throwing.
 */
export async function safeRequireAuth(
  allowedRoles?: readonly Role[],
): Promise<{ ctx: AuthContext } | { success: false; message: string }> {
  try {
    const ctx = await requireAuth(allowedRoles);
    return { ctx };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unauthorized";
    return { success: false, message };
  }
}
