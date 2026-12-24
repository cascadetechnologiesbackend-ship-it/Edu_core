import bcrypt from "bcryptjs";
import { db } from "@schoolmitra/database";
import { users, userRoles, roles, superAdminUsers, schools } from "@schoolmitra/database/schema";
import { staff, designations } from "@schoolmitra/database/schema";
import { eq, sql } from "drizzle-orm";
import { withAuthContext, withTenant } from "@/lib/tenant";
import { isDemoEmail } from "@/lib/demoGuardrails";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rateLimiter";
import { isAccountLocked, recordFailedAttempt, clearLockout } from "@/lib/accountLockout";
import { persistSecurityAuditEvent } from "@/lib/auditLogger";
import { decryptData } from "@/lib/encryption";
import { verifyDemoLaunchToken } from "./demoToken";
import { createRefreshSession } from "./refreshToken";
import type { SessionUser } from "./sessionToken";

export interface AuthenticateCredentialsInput {
  email: string;
  password?: string;
  totpCode?: string | null;
  demoToken?: string | null;
  ip?: string;
  userAgent?: string;
}

export type AuthenticateCredentialsResult =
  | { ok: true; user: SessionUser; refreshToken: string | null }
  | {
      ok: false;
      code:
        | "MISSING_CREDENTIALS"
        | "INVALID_CREDENTIALS"
        | "RATE_LIMIT_EXCEEDED"
        | "ACCOUNT_LOCKED"
        | "TOTP_REQUIRED"
        | "INVALID_TOTP";
      message: string;
    };

const ROLE_HIERARCHY: Record<string, number> = {
  SUPER_ADMIN: 100,
  SCHOOL_ADMIN: 90,
  PRINCIPAL: 80,
  EXAM_COORDINATOR: 75,
  HR_MANAGER: 70,
  ACCOUNTANT: 60,
  TEACHER: 50,
  LIBRARIAN: 40,
  TRANSPORT_MANAGER: 30,
  DRIVER: 20,
  PARENT: 10,
  STUDENT: 0,
};

export async function authenticateCredentials(
  input: AuthenticateCredentialsInput,
): Promise<AuthenticateCredentialsResult> {
  const email = input.email?.trim().toLowerCase() || "";
  const password = input.password ? String(input.password) : "";
  const totpCode = input.totpCode ? String(input.totpCode).trim() : null;
  const demoToken = input.demoToken ? String(input.demoToken).trim() : null;
  const ip = input.ip || "0.0.0.0";
  const ua = input.userAgent || "Unknown";

  if (!email || (!demoToken && !password)) {
    return {
      ok: false,
      code: "MISSING_CREDENTIALS",
      message: "Email and password are required.",
    };
  }

  let verifiedDemoPayload: { userId: string; schoolId: string; email: string } | null = null;
  if (demoToken) {
    const payload = verifyDemoLaunchToken(demoToken);
    if (!payload || payload.email !== email) {
      return {
        ok: false,
        code: "INVALID_CREDENTIALS",
        message: "Invalid or expired demo token.",
      };
    }
    verifiedDemoPayload = payload;
  }
  const isDemoLaunch = Boolean(verifiedDemoPayload);

  const isRateAllowed = await checkRateLimit(
    `login:${email}`,
    RATE_LIMITS.LOGIN.max,
    RATE_LIMITS.LOGIN.windowMs,
  );
  if (!isRateAllowed) {
    return {
      ok: false,
      code: "RATE_LIMIT_EXCEEDED",
      message: "Too many login attempts. Please wait a moment and try again.",
    };
  }

  if (await isAccountLocked(email)) {
    return {
      ok: false,
      code: "ACCOUNT_LOCKED",
      message:
        "Account is temporarily locked due to too many failed attempts. Please try again in 15 minutes.",
    };
  }

  const logFailedLogin = async (
    reason: string,
    targetUser?: { id?: string; schoolId?: string | null; role?: string },
  ) => {
    try {
      await persistSecurityAuditEvent({
        event: "FAILED_LOGIN",
        action: "FAILED_LOGIN",
        tableName: targetUser?.role === "SUPER_ADMIN" ? "super_admin_users" : "users",
        recordId: targetUser?.id || email,
        purposeId: "auth_security",
        userId: targetUser?.id,
        userEmail: email,
        userRole: targetUser?.role || "UNKNOWN",
        schoolId: targetUser?.schoolId,
        ipAddress: ip,
        userAgent: ua,
        metadata: { email, reason },
      });
    } catch (err) {
      console.error("[AUTH AUDIT] Failed to record FAILED_LOGIN:", err);
    }
  };

  if (!isDemoLaunch) {
    const [superAdmin] = await db
      .select({
        id: superAdminUsers.id,
        email: superAdminUsers.email,
        fullName: superAdminUsers.fullName,
        passwordHash: superAdminUsers.passwordHash,
        isActive: superAdminUsers.isActive,
        totpEnabled: superAdminUsers.totpEnabled,
        totpSecret: superAdminUsers.totpSecret,
      })
      .from(superAdminUsers)
      .where(sql`lower(${superAdminUsers.email}) = ${email}`)
      .limit(1);

    if (superAdmin && !superAdmin.isActive) {
      await recordFailedAttempt(email);
      await logFailedLogin("SUPER_ADMIN_INACTIVE", { id: superAdmin.id, role: "SUPER_ADMIN" });
      return {
        ok: false,
        code: "INVALID_CREDENTIALS",
        message: "Invalid email or password.",
      };
    }

    if (superAdmin && superAdmin.isActive) {
      const isValid = await bcrypt.compare(password, superAdmin.passwordHash);
      if (!isValid) {
        await recordFailedAttempt(email);
        await logFailedLogin("INVALID_PASSWORD", { id: superAdmin.id, role: "SUPER_ADMIN" });
        return {
          ok: false,
          code: "INVALID_CREDENTIALS",
          message: "Invalid email or password.",
        };
      }

      if (superAdmin.totpEnabled) {
        if (!totpCode) {
          return {
            ok: false,
            code: "TOTP_REQUIRED",
            message: "Two-factor authentication required.",
          };
        }
        const { authenticator } = await import("otplib");
        let secret = superAdmin.totpSecret;
        if (secret && secret.includes(":")) {
          const decrypted = decryptData(secret);
          if (decrypted) secret = decrypted;
        }
        authenticator.options = { ...authenticator.options, window: 1 };
        const isTotpValid = secret ? authenticator.check(totpCode, secret) : false;
        if (!isTotpValid) {
          await recordFailedAttempt(email);
          await logFailedLogin("INVALID_TOTP", { id: superAdmin.id, role: "SUPER_ADMIN" });
          return {
            ok: false,
            code: "INVALID_TOTP",
            message: "Invalid 2FA code.",
          };
        }
      }

      await clearLockout(email);
      let refreshToken: string | null = null;
      try {
        refreshToken = await createRefreshSession(superAdmin.id, ip, ua);
      } catch {}

      return {
        ok: true,
        user: {
          id: superAdmin.id,
          email: superAdmin.email,
          name: superAdmin.fullName,
          schoolId: null,
          role: "SUPER_ADMIN",
          mustChangePassword: false,
          sessionVersion: 1,
          isDemo: false,
        },
        refreshToken,
      };
    }
  }

  const [user] = await withAuthContext(async (tx) => {
    return await tx
      .select({
        id: users.id,
        email: users.email,
        passwordHash: users.passwordHash,
        isActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
        schoolId: users.schoolId,
        totpEnabled: users.totpEnabled,
        totpSecret: users.totpSecret,
        sessionVersion: users.sessionVersion,
      })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);
  });

  if (!user || !user.passwordHash || !user.isActive) {
    await recordFailedAttempt(email);
    await logFailedLogin(
      user ? (user.isActive ? "NO_PASSWORD" : "USER_INACTIVE") : "USER_NOT_FOUND",
      user ? { id: user.id, schoolId: user.schoolId } : undefined,
    );
    return {
      ok: false,
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password.",
    };
  }

  let isValid = false;
  if (isDemoLaunch && verifiedDemoPayload) {
    if (
      user.id === verifiedDemoPayload.userId &&
      user.schoolId === verifiedDemoPayload.schoolId &&
      user.schoolId
    ) {
      const [demoSchool] = await db
        .select({ featureFlags: schools.featureFlags })
        .from(schools)
        .where(eq(schools.id, user.schoolId))
        .limit(1);
      isValid = Boolean(
        (demoSchool?.featureFlags as Record<string, unknown> | null)?.demo_tenant === true,
      );
    }
  } else {
    isValid = await bcrypt.compare(password, user.passwordHash);
  }

  if (!isValid) {
    await recordFailedAttempt(email);
    await logFailedLogin("INVALID_PASSWORD", { id: user.id, schoolId: user.schoolId });
    return {
      ok: false,
      code: "INVALID_CREDENTIALS",
      message: "Invalid email or password.",
    };
  }

  if (user.totpEnabled) {
    if (!totpCode) {
      return {
        ok: false,
        code: "TOTP_REQUIRED",
        message: "Two-factor authentication required.",
      };
    }
    const { authenticator } = await import("otplib");
    let secret = user.totpSecret;
    if (secret && secret.includes(":")) {
      const decrypted = decryptData(secret);
      if (decrypted) secret = decrypted;
    }
    authenticator.options = { ...authenticator.options, window: 1 };
    const isTotpValid = secret ? authenticator.check(totpCode, secret) : false;
    if (!isTotpValid) {
      await recordFailedAttempt(email);
      await logFailedLogin("INVALID_TOTP", { id: user.id, schoolId: user.schoolId });
      return {
        ok: false,
        code: "INVALID_TOTP",
        message: "Invalid 2FA code.",
      };
    }
  }

  await clearLockout(email);

  const queryUserRoles = async (tx: any) => {
    return await tx
      .select({ roleName: roles.name })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(eq(userRoles.userId, user.id));
  };

  const userRolesList: { roleName: string }[] = await (user.schoolId
    ? withTenant(user.schoolId, queryUserRoles)
    : withAuthContext(queryUserRoles));

  const sortedRoles = userRolesList
    .map((r) => r.roleName)
    .sort((a, b) => (ROLE_HIERARCHY[b] ?? -1) - (ROLE_HIERARCHY[a] ?? -1));

  let resolvedRole = sortedRoles[0] ?? "STUDENT";
  if (user.schoolId) {
    try {
      const staffInfo = await withTenant(user.schoolId, async (tx) => {
        const [s] = await tx
          .select({ mappedRole: designations.mappedRole })
          .from(staff)
          .innerJoin(designations, eq(staff.designationId, designations.id))
          .where(eq(staff.userId, user.id))
          .limit(1);
        return s;
      });
      if (
        staffInfo?.mappedRole &&
        userRolesList.some((r) => r.roleName === staffInfo.mappedRole)
      ) {
        resolvedRole = staffInfo.mappedRole;
      }
    } catch {}
  }

  let refreshToken: string | null = null;
  try {
    refreshToken = await createRefreshSession(user.id, ip, ua);
  } catch {}

  return {
    ok: true,
    user: {
      id: user.id,
      email: user.email,
      name: email.split("@")[0] ?? "Unknown",
      schoolId: user.schoolId,
      role: resolvedRole,
      mustChangePassword: user.mustChangePassword ?? false,
      sessionVersion: user.sessionVersion ?? 1,
      isDemo: isDemoEmail(email),
    },
    refreshToken,
  };
}
