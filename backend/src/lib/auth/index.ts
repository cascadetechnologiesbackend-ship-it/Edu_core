import NextAuth from "next-auth";
import { authConfig } from "./auth.config";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { db } from "@/db";
import { users, userRoles, roles, superAdminUsers } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { withAuthContext, withPlatformContext, withTenant } from "@/lib/tenant";
import { isDemoEmail } from "@/lib/demoGuardrails";

// Per-invocation marker (GC'd immediately when auth() completes) preventing duplicate users.isActive
// DB roundtrips between jwt() -> session() within a single auth() call while keeping zero cross-request caching.
const liveVerifiedTokenRefs = new WeakSet<object>();

export const { auth, signIn, signOut, handlers } = NextAuth({
  ...authConfig,
  events: {
    async signOut() {
      try {
        const { cookies } = await import("next/headers");
        cookies().set("sm_impersonation", "", {
          path: "/",
          maxAge: 0,
          httpOnly: true,
          sameSite: "lax",
        });
      } catch {}
    },
  },
  callbacks: {
    ...authConfig.callbacks,
    async jwt(params) {
      let token = await (authConfig.callbacks?.jwt ? authConfig.callbacks.jwt(params) : params.token);
      if (params.user && token) {
        token.isDemo = (params.user as any).isDemo || false;
        if (typeof (params.user as any).sessionVersion === "number") {
          token.sessionVersion = (params.user as any).sessionVersion;
        }
      }
      if (token?.id && token.role === "SUPER_ADMIN") {
        try {
          const [dbSuperAdmin] = await withPlatformContext(async (tx) => {
            return await tx
              .select({ isActive: superAdminUsers.isActive })
              .from(superAdminUsers)
              .where(eq(superAdminUsers.id, token.id as string))
              .limit(1);
          });

          if (!dbSuperAdmin || !dbSuperAdmin.isActive) {
            token.isDeactivated = true;
            delete token.id;
            delete token.email;
            delete token.role;
            delete token.schoolId;
            return token;
          }
          liveVerifiedTokenRefs.add(token);
        } catch {
          token.isDeactivated = true;
          delete token.id;
          delete token.email;
          delete token.role;
          delete token.schoolId;
          return token;
        }
      } else if (token?.id && token.role !== "SUPER_ADMIN") {
        try {
          const schoolId = (token.schoolId as string) || (params.user as any)?.schoolId;
          const queryUser = async (tx: any) => {
            const [u] = await tx
              .select({
                mustChangePassword: users.mustChangePassword,
                isActive: users.isActive,
                sessionVersion: users.sessionVersion,
              })
              .from(users)
              .where(eq(users.id, token.id as string))
              .limit(1);
            return u;
          };

          const dbUser = await (schoolId
            ? withTenant(schoolId, queryUser)
            : withAuthContext(queryUser));

          if (dbUser) {
            const tokenVer = typeof token.sessionVersion === "number" ? token.sessionVersion : 1;
            const dbVer = typeof dbUser.sessionVersion === "number" ? dbUser.sessionVersion : 1;
            if (!dbUser.isActive || tokenVer < dbVer) {
              token.isDeactivated = true;
              delete token.id;
              delete token.email;
              delete token.role;
              delete token.schoolId;
              return token;
            }
            token.mustChangePassword = Boolean(dbUser.mustChangePassword);
            liveVerifiedTokenRefs.add(token);
          }
        } catch { }
      }
      return token;
    },
    async session(params) {
      if (params.token?.isDeactivated) {
        return null as any;
      }
      let session = await (authConfig.callbacks?.session ? authConfig.callbacks.session(params) : params.session);
      const currentUser = session?.user;
      if (
        currentUser?.id &&
        currentUser.role === "SUPER_ADMIN" &&
        !(params.token && liveVerifiedTokenRefs.has(params.token))
      ) {
        try {
          const [dbSuperAdmin] = await withPlatformContext(async (tx) => {
            return await tx
              .select({ isActive: superAdminUsers.isActive })
              .from(superAdminUsers)
              .where(eq(superAdminUsers.id, currentUser.id))
              .limit(1);
          });

          if (!dbSuperAdmin || !dbSuperAdmin.isActive) {
            return null as any;
          }
        } catch {
          return null as any;
        }
      } else if (
        currentUser?.id &&
        currentUser.role !== "SUPER_ADMIN" &&
        !(params.token && liveVerifiedTokenRefs.has(params.token))
      ) {
        try {
          const schoolId = (currentUser as any).schoolId || (params.token?.schoolId as string);
          const queryUser = async (tx: any) => {
            const [u] = await tx
              .select({ isActive: users.isActive })
              .from(users)
              .where(eq(users.id, currentUser.id))
              .limit(1);
            return u;
          };

          const dbUser = await (schoolId
            ? withTenant(schoolId, queryUser)
            : withAuthContext(queryUser));

          if (dbUser && !dbUser.isActive) {
            return null as any;
          }
        } catch { }
      }
      if (session?.user) {
        (session.user as any).isDemo = Boolean(params.token?.isDemo);
      }
      return session;
    },
  },
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
        totpCode: { label: "TOTP Code", type: "text" },
        demoToken: { label: "Demo Token", type: "text" },
      },
      async authorize(credentials) {
        const demoToken = credentials?.demoToken ? String(credentials.demoToken).trim() : null;
        if (!credentials?.email || (!demoToken && !credentials?.password)) {
          return null;
        }

        const email = String(credentials.email).trim().toLowerCase();
        const password = credentials.password ? String(credentials.password) : "";
        const totpCode = credentials.totpCode ? String(credentials.totpCode).trim() : null;

        let verifiedDemoPayload: { userId: string; schoolId: string; email: string } | null = null;
        if (demoToken) {
          const { verifyDemoLaunchToken } = await import("./demoToken");
          const payload = verifyDemoLaunchToken(demoToken);
          if (!payload || payload.email !== email) {
            return null;
          }
          verifiedDemoPayload = payload;
        }
        const isDemoLaunch = Boolean(verifiedDemoPayload);

        // Check rate limiting on login endpoint
        const { checkRateLimit, RATE_LIMITS } = await import("@/lib/rateLimiter");
        const isRateAllowed = await checkRateLimit(`login:${email}`, RATE_LIMITS.LOGIN.max, RATE_LIMITS.LOGIN.windowMs);
        if (!isRateAllowed) {
          throw new Error("RATE_LIMIT_EXCEEDED");
        }

        // Check for lockout before hitting DB
        const { isAccountLocked, recordFailedAttempt, clearLockout } =
          await import("@/lib/accountLockout");

        if (await isAccountLocked(email)) {
          throw new Error(
            "Account is temporarily locked due to too many failed attempts. Please try again in 15 minutes.",
          );
        }

        const logFailedLogin = async (reason: string, targetUser?: { id?: string; schoolId?: string | null; role?: string }) => {
          try {
            let ip = "127.0.0.1";
            let ua = "Unknown";
            try {
              const { headers } = await import("next/headers");
              const headerStore = headers();
              ip = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
              ua = headerStore.get("user-agent") || "Unknown";
            } catch { }

            const { persistSecurityAuditEvent } = await import("@/lib/auditLogger");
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
              metadata: {
                email,
                reason,
              },
            });
          } catch (err) {
            console.error("[AUTH AUDIT] Failed to record FAILED_LOGIN:", err);
          }
        };

        // 1. Check super_admin_users first (never permitted via demoLaunch)
        if (!isDemoLaunch) {
          const { superAdminUsers } = await import("@/db/schema/core");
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
            return null;
          }

          if (superAdmin && superAdmin.isActive) {
            const isValid = await bcrypt.compare(password, superAdmin.passwordHash);
            if (isValid) {
              // Check TOTP enforcement for SUPER_ADMIN
              if (superAdmin.totpEnabled) {
                if (!totpCode) {
                  // Return partial credential signal or require TOTP
                  throw new Error("TOTP_REQUIRED");
                }

                // Verify TOTP token using otplib with 1-step window skew tolerance (Flaw Audit P1 #11)
                const { authenticator } = await import("otplib");
                const { decryptData } = await import("@/lib/encryption");

                let secret = superAdmin.totpSecret;
                // Attempt decryption if secret was encrypted
                if (secret && secret.includes(":")) {
                  const decrypted = decryptData(secret);
                  if (decrypted) secret = decrypted;
                }

                authenticator.options = { ...authenticator.options, window: 1 };
                const isTotpValid = secret ? authenticator.check(totpCode, secret) : false;
                if (!isTotpValid) {
                  await recordFailedAttempt(email);
                  await logFailedLogin("INVALID_TOTP", { id: superAdmin.id, role: "SUPER_ADMIN" });
                  throw new Error("INVALID_TOTP");
                }
              }

              await clearLockout(email);
              // Mint refresh session cookie and clear any stale impersonation cookie
              try {
                const { cookies, headers } = await import("next/headers");
                const cookieStore = cookies();
                cookieStore.set("sm_impersonation", "", {
                  path: "/",
                  maxAge: 0,
                  httpOnly: true,
                  sameSite: "lax",
                });
                const headerStore = headers();
                const ip = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
                const ua = headerStore.get("user-agent") ?? "unknown";
                const { createRefreshSession } = await import("./refreshToken");
                const rawToken = await createRefreshSession(superAdmin.id, ip, ua);
                const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
                cookieStore.set("schoolmitra_refresh", rawToken, {
                  httpOnly: true,
                  secure: process.env.NODE_ENV === "production",
                  sameSite: "strict",
                  maxAge: 7 * 24 * 60 * 60,
                  path: `${basePath}/api/auth/refresh`,
                });
              } catch { }

              return {
                id: superAdmin.id,
                email: superAdmin.email,
                name: superAdmin.fullName,
                schoolId: null, // Super admins have no school ID
                role: "SUPER_ADMIN",
              };
            } else {
              await recordFailedAttempt(email);
              await logFailedLogin("INVALID_PASSWORD", { id: superAdmin.id, role: "SUPER_ADMIN" });
              return null;
            }
          }
        }

        // 2. Fetch regular user (Project only necessary columns - Flaw Audit P1 #10)
        // S4-T0: Use withAuthContext() to set app.current_role = 'SYSTEM_AUTH' in the
        // transaction. Migration 0030 added Arm 3 to the users RLS policy permitting
        // reads under this sentinel role, preventing login lockout from FORCE RLS.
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
          await logFailedLogin(user ? (user.isActive ? "NO_PASSWORD" : "USER_INACTIVE") : "USER_NOT_FOUND", user ? { id: user.id, schoolId: user.schoolId } : undefined);
          return null;
        }

        // Verify password OR verify signed DB-backed demo launch token
        let isValid = false;
        if (isDemoLaunch && verifiedDemoPayload) {
          if (user.id === verifiedDemoPayload.userId && user.schoolId === verifiedDemoPayload.schoolId && user.schoolId) {
            const { schools } = await import("@/db/schema/core");
            const [demoSchool] = await db
              .select({ featureFlags: schools.featureFlags })
              .from(schools)
              .where(eq(schools.id, user.schoolId))
              .limit(1);
            isValid = Boolean((demoSchool?.featureFlags as Record<string, unknown> | null)?.demo_tenant === true);
          }
        } else {
          isValid = await bcrypt.compare(password, user.passwordHash);
        }

        if (!isValid) {
          await recordFailedAttempt(email);
          await logFailedLogin("INVALID_PASSWORD", { id: user.id, schoolId: user.schoolId });
          return null;
        }

        // Check TOTP enforcement for tenant users (e.g., SCHOOL_ADMIN, PRINCIPAL, HR_MANAGER)
        if (user.totpEnabled) {
          if (!totpCode) {
            throw new Error("TOTP_REQUIRED");
          }
          const { authenticator } = await import("otplib");
          const { decryptData } = await import("@/lib/encryption");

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
            throw new Error("INVALID_TOTP");
          }
        }

        // Clear lockout on success
        await clearLockout(email);

        // Fetch user roles and sort by privilege hierarchy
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

        const sortedRoles = userRolesList
          .map((r: { roleName: string }) => r.roleName)
          .sort((a: string, b: string) => (ROLE_HIERARCHY[b] ?? -1) - (ROLE_HIERARCHY[a] ?? -1));

        // DECIDE-18: Resolve primary role by staff.designation.mappedRole first; fall back to highest privilege
        let resolvedRole = sortedRoles[0] ?? "STUDENT";
        if (user.schoolId) {
          try {
            const { staff, designations } = await import("@/db/schema/hr");
            const staffInfo = await withTenant(user.schoolId, async (tx) => {
              const [s] = await tx
                .select({ mappedRole: designations.mappedRole })
                .from(staff)
                .innerJoin(designations, eq(staff.designationId, designations.id))
                .where(eq(staff.userId, user.id))
                .limit(1);
              return s;
            });

            if (staffInfo?.mappedRole && userRolesList.some((r: { roleName: string }) => r.roleName === staffInfo.mappedRole)) {
              resolvedRole = staffInfo.mappedRole as typeof resolvedRole;
            }
          } catch { }
        }

        // Mint refresh session cookie and clear any stale impersonation cookie
        try {
          const { cookies, headers } = await import("next/headers");
          const cookieStore = cookies();
          cookieStore.set("sm_impersonation", "", {
            path: "/",
            maxAge: 0,
            httpOnly: true,
            sameSite: "lax",
          });
          const headerStore = headers();
          const ip = headerStore.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "127.0.0.1";
          const ua = headerStore.get("user-agent") ?? "unknown";
          const { createRefreshSession } = await import("./refreshToken");
          const rawToken = await createRefreshSession(user.id, ip, ua);
          const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
          cookieStore.set("schoolmitra_refresh", rawToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "strict",
            maxAge: 7 * 24 * 60 * 60,
            path: `${basePath}/api/auth/refresh`,
          });
        } catch { }

        // Return user object for NextAuth
        return {
          id: user.id,
          email: user.email,
          name: email.split("@")[0] ?? "Unknown",
          schoolId: user.schoolId,
          role: resolvedRole,
          mustChangePassword: user.mustChangePassword ?? false,
          sessionVersion: user.sessionVersion ?? 1,
          isDemo: isDemoEmail(email),
        };
      },
    }),
  ],
}) as any;
