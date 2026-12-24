import { AsyncLocalStorage } from "node:async_hooks";
import { db } from "@schoolmitra/database";
import { schools, users, userRoles, roles, superAdminUsers } from "@schoolmitra/database/schema";
import { eq, and } from "drizzle-orm";
import type { Role } from "@schoolmitra/validators";
import { withTenant, withPlatformContext } from "./tenant";
import { verifyImpersonationToken } from "./impersonation";
import { getCachedSchool, invalidateSchoolCache } from "./schoolCache";
import type { AuthSession } from "./auth/sessionToken";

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

export interface RequestAuthStore {
  session: AuthSession | null;
  rawImpersonationToken?: string | null;
  resolvedSession?: AuthSession | null;
  sessionChecked?: boolean;
  schoolCache?: Map<string, any>;
}

const requestAuthStorage = new AsyncLocalStorage<RequestAuthStore>();

/**
 * Binds verified server-side session & impersonation state for the duration of a
 * request/handler using Node AsyncLocalStorage (zero Next.js dependency).
 */
export function runWithRequestAuthContext<T>(
  store: RequestAuthStore,
  fn: () => T,
): T {
  return requestAuthStorage.run(
    {
      ...store,
      schoolCache: store.schoolCache ?? new Map<string, any>(),
    },
    fn,
  );
}

export function getRequestAuthStore(): RequestAuthStore | undefined {
  return requestAuthStorage.getStore();
}

export { invalidateSchoolCache };

/**
 * Verifies live DB account status and role validity for the session bound in
 * AsyncLocalStorage, failing closed if the DB check errors or user is inactive.
 */
export async function getCachedSession(): Promise<AuthSession | null> {
  const store = requestAuthStorage.getStore();
  if (store?.sessionChecked) {
    return store.resolvedSession ?? null;
  }

  const session = store?.session ?? null;
  if (!session?.user?.id) {
    if (store) {
      store.sessionChecked = true;
      store.resolvedSession = null;
    }
    return null;
  }

  const isSuperAdmin = session.user.role === "SUPER_ADMIN";
  const schoolId = session.user.schoolId;

  const runInContext = async (cb: (tx: any) => Promise<any>) => {
    if (schoolId && !isSuperAdmin) {
      return await withTenant(schoolId, cb);
    }
    return await withPlatformContext(cb);
  };

  try {
    const { userActive, hasRole } = await runInContext(async (tx) => {
      const client = tx || db;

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
        .select({
          isActive: users.isActive,
          sessionVersion: users.sessionVersion,
        })
        .from(users)
        .where(eq(users.id, session.user.id))
        .limit(1);

      if (!u || !u.isActive) {
        return { userActive: false, hasRole: false };
      }

      const tokenVer =
        typeof session.user.sessionVersion === "number"
          ? session.user.sessionVersion
          : 1;
      const dbVer = typeof u.sessionVersion === "number" ? u.sessionVersion : 1;
      if (tokenVer < dbVer) {
        return { userActive: false, hasRole: false };
      }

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
      if (store) {
        store.sessionChecked = true;
        store.resolvedSession = null;
      }
      return null;
    }
  } catch (err) {
    console.error("getCachedSession: user active/role status check failed - failing closed", err);
    if (store) {
      store.sessionChecked = true;
      store.resolvedSession = null;
    }
    return null;
  }

  if (store) {
    store.sessionChecked = true;
    store.resolvedSession = session;
  }
  return session;
}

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

function readImpersonationToken(): string | undefined {
  return requestAuthStorage.getStore()?.rawImpersonationToken ?? undefined;
}

export async function requireAuth(
  allowedRoles?: readonly Role[],
): Promise<AuthContext> {
  const session = await getCachedSession();

  if (!session?.user?.id) {
    throw new Error("UNAUTHORIZED");
  }

  const role = session.user.role as Role;
  let schoolId = session.user.schoolId ?? null;
  let effectiveRole = role;
  let isImpersonating = false;

  const rawImpCookie = readImpersonationToken();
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

  if (allowedRoles && allowedRoles.length > 0) {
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

    if (isImpersonating && allowedRoles.includes("SUPER_ADMIN")) {
      throw new Error(
        "FORBIDDEN: Platform SUPER_ADMIN actions are blocked while impersonating a school. Exit impersonation first.",
      );
    }

    if (!isImpersonating && role === "SUPER_ADMIN" && allowedRoles.includes("SUPER_ADMIN")) {
      return {
        userId: session.user.id,
        schoolId: schoolId ?? null,
        role: "SUPER_ADMIN",
        email: session.user.email ?? "",
      };
    }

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

export async function requireSchool(ctx: AuthContext) {
  let schoolId = ctx.schoolId;

  if (!schoolId && ctx.role === "SUPER_ADMIN") {
    const rawImpCookie = readImpersonationToken();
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

  const store = requestAuthStorage.getStore();
  if (store?.schoolCache?.has(schoolId)) {
    return store.schoolCache.get(schoolId);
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

  store?.schoolCache?.set(schoolId, school);
  return school;
}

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
