import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyReply } from "fastify";
import fastifyCookie from "@fastify/cookie";
import fastifyCors from "@fastify/cors";
import fastifyHelmet from "@fastify/helmet";
import fastifyRateLimit from "@fastify/rate-limit";
import { fastifyTRPCPlugin } from "@trpc/server/adapters/fastify";
import { sql, eq, and, isNull } from "drizzle-orm";
import { db } from "@schoolmitra/database";
import { schools, users, userRoles, roles, superAdminUsers, persons, students } from "@schoolmitra/database/schema";
import { staff, designations } from "@schoolmitra/database/schema";
import { getPresignedDownloadUrl } from "@/lib/storage";
import { changePasswordForActor } from "@/lib/account/accountService";
import { hashToken } from "@/lib/auth/refreshToken";
import { appRouter } from "./root";
import { createTRPCContext } from "./trpc";
import {
  getLiveGpsPingForActor,
  recordDeviceGpsPing,
} from "@/lib/transport/transportService";
import {
  enqueueBulkReportCardsForActor,
  generateAdmitCardPdfForActor,
  generateDatesheetPdfForActor,
  generateReportCardPdfForActor,
  listBulkReportCardJobsForActor,
} from "@/lib/exams/examsPdfService";
import {
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifySessionToken,
  type AuthSession,
} from "@/lib/auth/sessionToken";
import { authenticateCredentials } from "@/lib/auth/credentialsService";
import {
  createRefreshSession,
  rotateRefreshSession,
  revokeAllUserSessions,
} from "@/lib/auth/refreshToken";
import {
  confirmTenantTotpSetup,
  confirmTotpSetup,
  initiateTenantTotpSetup,
  initiateTotpSetup,
} from "@/lib/auth/totp";
import { Readable } from "node:stream";
import { signImpersonationToken, verifyImpersonationToken } from "@/lib/impersonation";
import {
  getCachedSession,
  requireAuth,
  requireSchool,
  runWithRequestAuthContext,
  validateImpersonationTokenForUser,
} from "../lib/serverAuth";
import { runWithClientRequestContext } from "../lib/requestContext";
import { assertRouteAccess } from "../lib/routeGuards";
import {
  listDataExportJobsWithProgress,
  getExportDownloadUrl,
  prepareExportDownloadStream,
  verifyExportReadyForDownload,
} from "../lib/dataExportService";
import { exportPfEcrText } from "../lib/hr/hrService";
import { getEligibleTeachers } from "../lib/academics/academicsCoreService";
import {
  getPublicPqcManifest,
  verifyDocumentHybrid,
  type HybridSignatureBundle,
} from "../lib/pqc/pqcSuite";
import { registerCheckpoint7Routes } from "./routes/checkpoint7Routes";
import { generateAccountingExportForActor } from "../lib/accounting/accountingExportService";
import {
  createRazorpayOrderForActor,
  generateReceiptPdfForActor,
  handleRazorpayWebhookRaw,
  verifyRazorpayPaymentForActor,
  type HttpActor,
} from "../lib/fees/razorpayHttpService";
import { getCachedSchool } from "../lib/schoolCache";
import { isAccountLocked } from "../lib/accountLockout";
import { withAuthContext, withPlatformContext, withTenant } from "@schoolmitra/database/tenant";
import { isRedisAvailable, redis } from "@/lib/rateLimiter";
import { logPlatformAuditEvent, persistSecurityAuditEvent } from "@/lib/auditLogger";
import { isDemoEmail } from "@/lib/demoGuardrails";
import { getStudentFeedForActor } from "@/lib/student/studentService";
import { StudentScopeError } from "@/lib/studentEventEngine/scopeResolver";
import {
  dismissTeacherFeedCardForActor,
  getTeacherFeedForActor,
} from "@/lib/teacher/teacherPagesService";
import {
  acceptSubstitutionForActor,
  declineSubstitutionForActor,
} from "@/lib/teacher/teacherClassOpsService";
import {
  dismissParentFeedCardForActor,
  getParentBusTrackingForActor,
  getParentFeedForActor,
} from "@/lib/parent/parentService";
import { generateUdiseSdmsExportCsv } from "@/lib/students/complianceSyncService";
import { buildAnnexure1FormHtml } from "@/lib/apaarConsentService";

const serverStartTime = Date.now();

function parseTargetRoles(raw: string | undefined): string[] {
  if (!raw || !raw.trim()) return ["ALL"];
  const parsed = raw
    .split(",")
    .map((r) => r.trim().toUpperCase())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : ["ALL"];
}

function parseTrustProxyConfig():
  | boolean
  | string[]
  | ((address: string, hop: number) => boolean) {
  const raw = process.env.TRUST_PROXY_HOPS?.trim();
  if (!raw) {
    // Default to 1 proxy hop in production (ALB/Nginx/Cloudflare), disabled locally
    return process.env.NODE_ENV === "production"
      ? (_address, hop) => hop <= 1
      : false;
  }
  const lower = raw.toLowerCase();
  if (lower === "false" || lower === "0" || lower === "none") return false;
  if (lower === "true") {
    // Never allow unbounded trustProxy: true; coerce to single trusted hop
    return (_address, hop) => hop <= 1;
  }
  if (/^\d+$/.test(raw)) {
    const hops = Number.parseInt(raw, 10);
    return hops > 0 ? (_address, hop) => hop <= hops : false;
  }
  const cidrs = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return cidrs.length > 0 ? cidrs : false;
}

function getClientIp(req: FastifyRequest): string {
  // Rely strictly on Fastify's bounded trustProxy resolution (never parse raw X-Forwarded-For directly)
  return req.ip || req.socket?.remoteAddress || "0.0.0.0";
}

function extractRequestTokens(req: FastifyRequest): {
  sessionToken: string | null;
  impersonationToken: string | null;
} {
  const authHeader = req.headers.authorization;
  const bearer =
    typeof authHeader === "string" && authHeader.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : null;

  const cookies = (req.cookies || {}) as Record<string, string | undefined>;
  return {
    sessionToken: bearer || cookies[SESSION_COOKIE_NAME] || null,
    impersonationToken: cookies["sm_impersonation"] || null,
  };
}

async function resolveVerifiedSession(req: FastifyRequest): Promise<{
  session: AuthSession | null;
  impersonationToken: string | null;
}> {
  const { sessionToken, impersonationToken } = extractRequestTokens(req);
  const session = await verifySessionToken(sessionToken);
  return { session, impersonationToken };
}

function setSessionCookie(reply: FastifyReply, token: string) {
  reply.setCookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 8 * 60 * 60,
  });
}

function setRefreshCookie(reply: FastifyReply, token: string) {
  reply.setCookie("schoolmitra_refresh", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/auth/refresh",
    maxAge: 7 * 24 * 60 * 60,
  });
}

function clearAuthCookies(reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
  reply.clearCookie("schoolmitra_refresh", { path: "/api/auth/refresh" });
  reply.clearCookie("sm_impersonation", { path: "/" });
}

export async function buildBackendApp(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: process.env.NODE_ENV !== "test",
    trustProxy: parseTrustProxyConfig(),
    bodyLimit: 2 * 1024 * 1024, // 2 MiB default cap to mitigate oversized payload DoS
    connectionTimeout: 30_000,
    requestTimeout: 30_000,
    keepAliveTimeout: 65_000,
  });

  const rawOrigins =
    process.env.CORS_ORIGIN ||
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.NODE_ENV === "production" ? "" : "http://localhost:3002");
  if (process.env.NODE_ENV === "production" && !rawOrigins.trim()) {
    throw new Error(
      "FATAL: CORS_ORIGIN or NEXT_PUBLIC_APP_URL must be configured in production.",
    );
  }
  const allowedOrigins = rawOrigins
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  await app.register(fastifyHelmet, {
    contentSecurityPolicy: false,
  });

  await app.register(fastifyCors, {
    origin: allowedOrigins.length > 0 ? allowedOrigins : true,
    credentials: true,
  });

  await app.register(fastifyCookie);

  const localBenchBypass =
    process.env.LOCAL_LOAD_TEST_BYPASS === "true" &&
    process.env.NODE_ENV !== "production";

  await app.register(fastifyRateLimit, {
    max: process.env.NODE_ENV === "test" ? 10_000 : 300,
    timeWindow: "1 minute",
    skipOnError: process.env.NODE_ENV !== "production",
    redis: redis.status === "ready" ? redis : undefined,
    allowList: (req) => {
      if (!localBenchBypass || process.env.NODE_ENV === "production") return false;
      // Check raw socket peer only (never X-Forwarded-For) so spoofed headers cannot bypass
      if (req.headers["x-forwarded-for"]) return false;
      const peer = req.socket?.remoteAddress || "";
      return peer === "127.0.0.1" || peer === "::1" || peer === "::ffff:127.0.0.1";
    },
    keyGenerator: (req) => {
      const { sessionToken } = extractRequestTokens(req);
      if (sessionToken) {
        // Stable suffix avoids storing raw JWT in limiter memory/Redis keys
        return `tok:${sessionToken.slice(-24)}`;
      }
      return `ip:${getClientIp(req)}`;
    },
  });

  // ─── Health & Version Probes ────────────────────────────────────────────────
  app.get("/api/health", async (_req, reply) => {
    let dbHealthy = false;
    let redisHealthy = false;

    try {
      await db.execute(sql`SELECT 1`);
      dbHealthy = true;
    } catch {
      dbHealthy = false;
    }

    if (isRedisAvailable()) {
      try {
        await redis.ping();
        redisHealthy = true;
      } catch {
        redisHealthy = false;
      }
    }

    const status = dbHealthy ? "healthy" : "unhealthy";
    return reply.code(dbHealthy ? 200 : 503).send({
      ok: dbHealthy,
      status,
      service: "educore-backend",
      db: dbHealthy ? "connected" : "disconnected",
      database: dbHealthy ? "ok" : "error",
      redis: redisHealthy ? "connected" : "unavailable",
      valkey: redisHealthy ? "ok" : "degraded",
      version: process.env.NEXT_PUBLIC_APP_VERSION || "11.67.2",
      buildId:
        process.env.NEXT_PUBLIC_BUILD_ID ||
        process.env.RENDER_GIT_COMMIT ||
        String(serverStartTime),
      uptimeSeconds: Math.floor((Date.now() - serverStartTime) / 1000),
    });
  });

  app.get("/api/version", async (_req, reply) => {
    reply.header("Cache-Control", "no-store, no-cache, must-revalidate");
    return reply.code(200).send({
      version: process.env.NEXT_PUBLIC_APP_VERSION || "11.67.2",
      buildId:
        process.env.NEXT_PUBLIC_BUILD_ID ||
        process.env.RENDER_GIT_COMMIT ||
        process.env.VERCEL_GIT_COMMIT_SHA ||
        "dev",
      targetRoles: parseTargetRoles(process.env.UPDATE_TARGET_ROLES),
    });
  });

  // ─── Auth REST Endpoints ────────────────────────────────────────────────────
  app.post(
    "/api/auth/login",
    {
      config: {
        rateLimit: {
          max: process.env.NODE_ENV === "test" ? 10_000 : 20,
          timeWindow: "1 minute",
          keyGenerator: (req: FastifyRequest) => `login:${getClientIp(req)}`,
        },
      },
    },
    async (req, reply) => {
    const body = (req.body || {}) as {
      email?: string;
      password?: string;
      totpCode?: string;
      demoToken?: string;
    };

    const result = await authenticateCredentials({
      email: body.email || "",
      ...(body.password !== undefined ? { password: body.password } : {}),
      totpCode: body.totpCode ?? null,
      demoToken: body.demoToken ?? null,
      ip: getClientIp(req),
      userAgent:
        typeof req.headers["user-agent"] === "string"
          ? req.headers["user-agent"]
          : "Unknown",
    });

    if (!result.ok) {
      const statusCode =
        result.code === "RATE_LIMIT_EXCEEDED"
          ? 429
          : result.code === "ACCOUNT_LOCKED"
            ? 423
            : result.code === "TOTP_REQUIRED" || result.code === "INVALID_TOTP"
              ? 403
              : result.code === "MISSING_CREDENTIALS"
                ? 400
                : 401;
      return reply.code(statusCode).send({
        error: result.code,
        message: result.message,
      });
    }

    const sessionToken = await signSessionToken(result.user);
    reply.clearCookie("sm_impersonation", { path: "/" });
    setSessionCookie(reply, sessionToken);
    if (result.refreshToken) {
      setRefreshCookie(reply, result.refreshToken);
    }

    return reply.code(200).send({
      user: result.user,
      token: sessionToken,
    });
  },
  );

  app.post("/api/auth/logout", async (req, reply) => {
    const { session } = await resolveVerifiedSession(req);
    if (session?.user?.id) {
      try {
        await revokeAllUserSessions(session.user.id);
      } catch (err) {
        console.error("[AuthLogout] Failed to revoke DB refresh sessions:", err);
      }
    }
    clearAuthCookies(reply);
    return reply.code(200).send({ success: true });
  });

  app.post("/api/auth/refresh", async (req, reply) => {
    const cookies = (req.cookies || {}) as Record<string, string | undefined>;
    const rawRefresh = cookies["schoolmitra_refresh"];
    if (!rawRefresh) {
      return reply.code(401).send({ error: "NO_REFRESH_TOKEN" });
    }

    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "unknown";

    const rotated = await rotateRefreshSession(rawRefresh, ip, ua);
    if (!rotated) {
      clearAuthCookies(reply);
      return reply.code(401).send({ error: "INVALID_REFRESH_TOKEN" });
    }

    // Re-hydrate active user/super-admin strictly from DB
    const [sa] = await withPlatformContext(async (tx) => {
      return await tx
        .select({
          id: superAdminUsers.id,
          email: superAdminUsers.email,
          fullName: superAdminUsers.fullName,
          isActive: superAdminUsers.isActive,
        })
        .from(superAdminUsers)
        .where(eq(superAdminUsers.id, rotated.userId))
        .limit(1);
    });

    if (sa && sa.isActive) {
      const token = await signSessionToken({
        id: sa.id,
        email: sa.email,
        name: sa.fullName,
        schoolId: null,
        role: "SUPER_ADMIN",
        mustChangePassword: false,
        sessionVersion: 1,
        isDemo: false,
      });
      setSessionCookie(reply, token);
      setRefreshCookie(reply, rotated.newToken);
      return reply.code(200).send({ ok: true });
    }

    const [u] = await withAuthContext(async (tx) => {
      return await tx
        .select({
          id: users.id,
          email: users.email,
          schoolId: users.schoolId,
          isActive: users.isActive,
          mustChangePassword: users.mustChangePassword,
          sessionVersion: users.sessionVersion,
        })
        .from(users)
        .where(eq(users.id, rotated.userId))
        .limit(1);
    });

    if (!u || !u.isActive) {
      clearAuthCookies(reply);
      return reply.code(401).send({ error: "USER_INACTIVE" });
    }

    const queryRoles = async (tx: any) =>
      await tx
        .select({ roleName: roles.name })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(eq(userRoles.userId, u.id));
    const rolesList: { roleName: string }[] = await (u.schoolId
      ? withTenant(u.schoolId, queryRoles)
      : withAuthContext(queryRoles));
    let role = rolesList[0]?.roleName ?? "STUDENT";
    if (u.schoolId) {
      try {
        const staffInfo = await withTenant(u.schoolId, async (tx) => {
          const [s] = await tx
            .select({ mappedRole: designations.mappedRole })
            .from(staff)
            .innerJoin(designations, eq(staff.designationId, designations.id))
            .where(eq(staff.userId, u.id))
            .limit(1);
          return s;
        });
        if (
          staffInfo?.mappedRole &&
          rolesList.some((r) => r.roleName === staffInfo.mappedRole)
        ) {
          role = staffInfo.mappedRole;
        }
      } catch {}
    }

    const token = await signSessionToken({
      id: u.id,
      email: u.email,
      name: u.email.split("@")[0] ?? "User",
      schoolId: u.schoolId,
      role,
      mustChangePassword: Boolean(u.mustChangePassword),
      sessionVersion: u.sessionVersion ?? 1,
      isDemo: isDemoEmail(u.email),
    });
    setSessionCookie(reply, token);
    setRefreshCookie(reply, rotated.newToken);
    return reply.code(200).send({ ok: true });
  });

  app.get("/api/auth/lockout", async (req, reply) => {
    const query = (req.query || {}) as { email?: string };
    const email = typeof query.email === "string" ? query.email.trim() : "";
    if (!email) {
      return reply.code(200).send({ locked: false });
    }
    try {
      const locked = await isAccountLocked(email);
      return reply.code(200).send({ locked });
    } catch {
      return reply.code(200).send({ locked: false });
    }
  });

  // Rate-limited, strictly non-enumerating password reset instructions endpoint
  app.post(
    "/api/auth/reset-password",
    {
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
        },
      },
    },
    async (_req, reply) => {
      return reply.code(200).send({
        success: true,
        message:
          "If an account matches those details, please contact your School Administrator or HR Manager to issue a secure one-time password reset. For your security, we do not disclose whether an account exists.",
      });
    },
  );

  // ─── Forgot Password via Mobile OTP (All Roles · Non-Enumerating) ───────────
  app.post(
    "/api/auth/forgot-password/request-otp",
    {
      bodyLimit: 8 * 1024,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      try {
        const { requestMobileResetOtp } = await import(
          "../lib/auth/mobilePasswordResetService"
        );
        const body = (req.body || {}) as { mobile?: string };
        const res = await requestMobileResetOtp({ mobile: String(body.mobile || "") });
        return reply.code(200).send(res);
      } catch (err: any) {
        return reply.code(400).send({
          success: false,
          error: err?.issues?.[0]?.message || err?.message || "Invalid mobile number.",
        });
      }
    },
  );

  app.post(
    "/api/auth/forgot-password/verify-otp",
    {
      bodyLimit: 8 * 1024,
      config: { rateLimit: { max: 15, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      try {
        const { verifyMobileResetOtp } = await import(
          "../lib/auth/mobilePasswordResetService"
        );
        const body = (req.body || {}) as { mobile?: string; otp?: string };
        const res = await verifyMobileResetOtp({
          mobile: String(body.mobile || ""),
          otp: String(body.otp || ""),
        });
        return reply.code(200).send(res);
      } catch (err: any) {
        return reply.code(400).send({
          success: false,
          error: err?.message || "Invalid or expired verification code.",
        });
      }
    },
  );

  app.post(
    "/api/auth/forgot-password/reset",
    {
      bodyLimit: 8 * 1024,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (req, reply) => {
      try {
        const { completeMobilePasswordReset } = await import(
          "../lib/auth/mobilePasswordResetService"
        );
        const body = (req.body || {}) as {
          resetToken?: string;
          accountId?: string;
          newPassword?: string;
        };
        const res = await completeMobilePasswordReset(
          {
            resetToken: String(body.resetToken || ""),
            accountId: String(body.accountId || ""),
            newPassword: String(body.newPassword || ""),
          },
          { ipAddress: req.ip, userAgent: String(req.headers["user-agent"] || "") },
        );
        return reply.code(200).send(res);
      } catch (err: any) {
        const msg = String(err?.message || "Password reset failed.");
        const status = msg.startsWith("FORBIDDEN") ? 403 : 400;
        return reply.code(status).send({
          success: false,
          error: err?.issues?.[0]?.message || msg,
        });
      }
    },
  );

  // ─── Post-Quantum Cryptography Public Verification Endpoints ─────────────────
  app.get("/api/security/pqc-manifest", async (_req, reply) => {
    return reply.code(200).send(getPublicPqcManifest());
  });

  app.post(
    "/api/security/verify-proof",
    {
      bodyLimit: 32 * 1024, // 32 KiB cap prevents unauthenticated ML-DSA-65 CPU DoS
      config: {
        rateLimit: { max: 30, timeWindow: "1 minute" },
      },
    },
    async (req, reply) => {
      const body = (req.body || {}) as {
        payload?: unknown;
        proof?: HybridSignatureBundle;
      };
      if (
        typeof body.payload !== "string" ||
        body.payload.length === 0 ||
        body.payload.length > 16 * 1024 ||
        !body.proof ||
        typeof body.proof !== "object" ||
        body.proof.v !== "pqc-sig-v1" ||
        typeof body.proof.digestHex !== "string" ||
        typeof body.proof.ed25519SignatureB64 !== "string" ||
        typeof body.proof.mlDsa65SignatureB64 !== "string"
      ) {
        return reply
          .code(400)
          .send({ valid: false, error: "Valid payload and pqc-sig-v1 proof are required." });
      }
      const manifest = getPublicPqcManifest();
      if (!manifest.configured || !manifest.signingPublicKeys) {
        return reply.code(503).send({
          valid: false,
          configured: false,
          error: "PQC signing keys are not configured on this server.",
        });
      }
      const valid = verifyDocumentHybrid(
        body.payload,
        body.proof,
        manifest.signingPublicKeys,
      );
      return reply.code(200).send({
        valid,
        configured: true,
        suite: manifest.suite.signature,
        keyId: manifest.activeKeyId,
      });
    },
  );

  app.post("/api/profile/change-password", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    if (!session?.user?.id) {
      return reply.code(401).send({ success: false, message: "Unauthorized" });
    }
    const body = (req.body || {}) as {
      currentPassword?: string;
      newPassword?: string;
      confirmPassword?: string;
    };
    const cookies = (req.cookies || {}) as Record<string, string | undefined>;
    const currentRefreshToken = cookies.schoolmitra_refresh || null;
    const currentSessionTokenHash = currentRefreshToken ? hashToken(currentRefreshToken) : null;

    return await runWithRequestAuthContext(
      { session, rawImpersonationToken: impersonationToken },
      async () => {
        const res = await changePasswordForActor({
          currentPassword: String(body.currentPassword || ""),
          newPassword: String(body.newPassword || ""),
          confirmPassword: String(body.confirmPassword || ""),
          currentSessionTokenHash,
        });
        if (!res.success) {
          const status = res.code === "FORBIDDEN" ? 403 : res.code === "NOT_FOUND" ? 404 : 400;
          return reply.code(status).send(res);
        }

        const freshSessionToken = await signSessionToken({
          ...session.user,
          mustChangePassword: false,
          sessionVersion: res.sessionVersion,
        });
        const ip = getClientIp(req);
        const ua = String(req.headers["user-agent"] || "unknown");
        const freshRefreshToken = await createRefreshSession(session.user.id, ip, ua);
        setSessionCookie(reply, freshSessionToken);
        setRefreshCookie(reply, freshRefreshToken);

        return reply.code(200).send({
          success: true,
          message: res.message,
        });
      },
    );
  });

  app.get("/api/auth/me", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    return await runWithRequestAuthContext(
      { session, rawImpersonationToken: impersonationToken },
      async () => {
        try {
          const liveSession = await getCachedSession();
          if (!liveSession) {
            return reply.code(401).send({ error: "UNAUTHORIZED" });
          }
          const ctx = await requireAuth();

          let impersonation: {
            schoolId: string;
            schoolName: string;
            role: "SCHOOL_ADMIN";
            superAdminId: string;
            superAdminEmail: string;
            exp: number;
          } | null = null;

          if (impersonationToken && liveSession.user.role === "SUPER_ADMIN") {
            const impCheck = await validateImpersonationTokenForUser(impersonationToken, {
              id: liveSession.user.id,
              role: liveSession.user.role,
            });
            if (impCheck.status === "active") {
              impersonation = impCheck.state;
            }
          }

          let school: {
            id: string;
            name: string;
            code: string | null;
            board: string | null;
            status: string | null;
            isActive: boolean;
          } | null = null;

          if (ctx.schoolId) {
            const cachedSchool = await getCachedSchool(ctx.schoolId).catch(() => null);
            if (cachedSchool) {
              school = {
                id: cachedSchool.id,
                name: cachedSchool.name,
                code: cachedSchool.code ?? null,
                board: cachedSchool.board ?? null,
                status: cachedSchool.status ?? null,
                isActive: Boolean(cachedSchool.isActive),
              };
            }
          }

          let image: string | null = null;
          try {
            const runScoped = <T>(cb: (tx: any) => Promise<T>) =>
              ctx.schoolId ? withTenant(ctx.schoolId, cb) : withPlatformContext(cb);
            const photoKey = await runScoped(async (tx) => {
              const p = await tx.query.persons.findFirst({
                where: and(eq(persons.userId, ctx.userId), isNull(persons.deletedAt)),
                columns: { photoS3Key: true },
              });
              if (p?.photoS3Key) return p.photoS3Key;
              if (ctx.schoolId) {
                const st = await tx.query.staff.findFirst({
                  where: and(eq(staff.userId, ctx.userId), isNull(staff.deletedAt)),
                  columns: { photoS3Key: true },
                });
                if (st?.photoS3Key) return st.photoS3Key;
                const stu = await tx.query.students.findFirst({
                  where: and(eq(students.userId, ctx.userId), isNull(students.deletedAt)),
                  columns: { photoS3Key: true },
                });
                if (stu?.photoS3Key) return stu.photoS3Key;
              }
              return null;
            });
            if (photoKey) {
              image = await getPresignedDownloadUrl(photoKey, 900);
            }
          } catch {}

          return reply.code(200).send({
            user: {
              id: ctx.userId,
              userId: ctx.userId,
              schoolId: ctx.schoolId,
              role: ctx.role,
              baseRole: liveSession.user.role,
              email: ctx.email,
              name: liveSession.user.name ?? null,
              image,
              isActive: true,
              mustChangePassword: Boolean(liveSession.user.mustChangePassword),
              isDemo: Boolean(liveSession.user.isDemo),
              ...(ctx.isImpersonating
                ? {
                    isImpersonating: true,
                    impersonatedBySuperAdminId: ctx.impersonatedBySuperAdminId,
                  }
                : {}),
            },
            school,
            impersonation,
          });
        } catch (err: any) {
          const msg = err instanceof Error ? err.message : "UNAUTHORIZED";
          return reply.code(msg.startsWith("FORBIDDEN") ? 403 : 401).send({
            error: msg,
          });
        }
      },
    );
  });

  app.post("/api/auth/totp/setup", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    return await runWithRequestAuthContext(
      { session, rawImpersonationToken: impersonationToken },
      async () => {
        try {
          const ctx = await requireAuth();
          if (ctx.role === "SUPER_ADMIN" && !ctx.isImpersonating) {
            const setup = await initiateTotpSetup(ctx.userId);
            return reply.code(200).send(setup);
          }
          if (!ctx.schoolId) {
            return reply.code(400).send({ error: "Missing school context" });
          }
          const setup = await initiateTenantTotpSetup(ctx.userId, ctx.schoolId);
          return reply.code(200).send(setup);
        } catch (err: any) {
          const msg = err instanceof Error ? err.message : "UNAUTHORIZED";
          return reply.code(msg.startsWith("FORBIDDEN") ? 403 : 401).send({
            error: msg,
          });
        }
      },
    );
  });

  app.post("/api/auth/totp/verify", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const body = (req.body || {}) as { code?: string };
    const code = body.code?.trim() || "";
    if (!code) {
      return reply.code(400).send({ error: "TOTP code is required" });
    }

    return await runWithRequestAuthContext(
      { session, rawImpersonationToken: impersonationToken },
      async () => {
        try {
          const ctx = await requireAuth();
          const verified =
            ctx.role === "SUPER_ADMIN" && !ctx.isImpersonating
              ? await confirmTotpSetup(ctx.userId, code)
              : ctx.schoolId
                ? await confirmTenantTotpSetup(ctx.userId, ctx.schoolId, code)
                : false;

          if (!verified) {
            return reply.code(400).send({ verified: false, error: "Invalid TOTP code" });
          }
          return reply.code(200).send({ verified: true });
        } catch (err: any) {
          const msg = err instanceof Error ? err.message : "UNAUTHORIZED";
          return reply.code(msg.startsWith("FORBIDDEN") ? 403 : 401).send({
            error: msg,
          });
        }
      },
    );
  });

  app.post("/api/auth/impersonate", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const body = (req.body || {}) as { schoolId?: string };
    const schoolId = body.schoolId?.trim() || "";
    if (!schoolId) {
      return reply.code(400).send({ error: "schoolId is required" });
    }

    return await runWithRequestAuthContext(
      { session, rawImpersonationToken: impersonationToken },
      async () => {
        try {
          const ctx = await requireAuth(["SUPER_ADMIN"]);
          const [targetSchool] = await withPlatformContext(async (tx) => {
            return await tx
              .select({
                id: schools.id,
                name: schools.name,
                isActive: schools.isActive,
                status: schools.status,
                deletedAt: schools.deletedAt,
              })
              .from(schools)
              .where(eq(schools.id, schoolId))
              .limit(1);
          });

          if (
            !targetSchool ||
            !targetSchool.isActive ||
            targetSchool.deletedAt != null ||
            (targetSchool.status && targetSchool.status !== "ACTIVE")
          ) {
            return reply
              .code(404)
              .send({ error: "Target school not found or inactive" });
          }

          const token = signImpersonationToken({
            superAdminId: ctx.userId,
            superAdminEmail: ctx.email,
            schoolId: targetSchool.id,
            schoolName: targetSchool.name,
            role: "SCHOOL_ADMIN",
          });

          reply.setCookie("sm_impersonation", token, {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "lax",
            path: "/",
            maxAge: 60 * 60,
          });

          await persistSecurityAuditEvent({
            event: "IMPERSONATION_START",
            action: "WRITE",
            tableName: "schools",
            recordId: targetSchool.id,
            purposeId: "platform_governance",
            userId: ctx.userId,
            userEmail: ctx.email,
            userRole: "SUPER_ADMIN",
            schoolId: targetSchool.id,
            ipAddress: getClientIp(req),
            userAgent:
              typeof req.headers["user-agent"] === "string"
                ? req.headers["user-agent"]
                : "Unknown",
            metadata: { targetSchoolName: targetSchool.name },
          }).catch(() => {});

          return reply.code(200).send({
            success: true,
            schoolId: targetSchool.id,
            schoolName: targetSchool.name,
          });
        } catch (err: any) {
          const msg = err instanceof Error ? err.message : "UNAUTHORIZED";
          return reply.code(msg.startsWith("FORBIDDEN") ? 403 : 401).send({
            error: msg,
          });
        }
      },
    );
  });

  app.delete("/api/auth/impersonate", async (_req, reply) => {
    reply.clearCookie("sm_impersonation", { path: "/" });
    return reply.code(200).send({ success: true });
  });

  app.post("/api/super-admin/impersonation/exit", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    if (!session?.user) {
      return reply.code(401).send({ error: "Unauthorized" });
    }
    if (session.user.role !== "SUPER_ADMIN") {
      return reply.code(403).send({ error: "Forbidden" });
    }
    const parsed = verifyImpersonationToken(impersonationToken ?? undefined);
    if (parsed?.schoolId && parsed.superAdminId === session.user.id) {
      await logPlatformAuditEvent({
        superAdminId: session.user.id,
        superAdminEmail: session.user.email ?? "",
        action: "EXIT_IMPERSONATION",
        targetSchoolId: parsed.schoolId,
        entityType: "school",
        entityId: parsed.schoolId,
        metadata: {
          schoolName: parsed.schoolName || "School Instance",
        },
      }).catch(() => {});
    }
    reply.clearCookie("sm_impersonation", { path: "/" });
    return reply.code(200).send({ success: true });
  });

  // ─── Settings Data Export Archive REST Endpoints ────────────────────────────
  const EXPORT_UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  const mapExportErrStatus = (msg: string) => {
    if (msg.includes("UNAUTHORIZED") || msg.includes("Unauthorized")) return 401;
    if (msg.includes("FORBIDDEN") || msg.includes("Forbidden") || msg.includes("Access Denied")) return 403;
    if (msg.includes("expired")) return 410;
    if (msg.includes("not found")) return 404;
    return 400;
  };

  app.get("/api/settings/export-archive", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
            const access = assertRouteAccess(ctx.role, "/settings/data-export", {
              id: ctx.userId,
              email: ctx.email,
              schoolId: ctx.schoolId ?? undefined,
            });
            if (!access.allowed) {
              return reply.code(403).send({ error: "Forbidden" });
            }
            const school = await requireSchool(ctx);
            const jobs = await listDataExportJobsWithProgress(school.id, {
              userId: ctx.userId,
              role: ctx.role,
              email: ctx.email,
            });
            reply.header("Cache-Control", "no-store");
            return reply.code(200).send({ jobs });
          } catch (err: any) {
            const msg = err?.message || "Failed to fetch export jobs";
            const status = msg.includes("UNAUTHORIZED") || msg.includes("Unauthorized")
              ? 401
              : msg.includes("FORBIDDEN") || msg.includes("Forbidden")
                ? 403
                : 500;
            return reply.code(status).send({ error: msg });
          }
        },
      ),
    );
  });

  app.head("/api/settings/export-archive/:jobId/download", async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            if (!jobId || !EXPORT_UUID_RE.test(jobId)) {
              throw new Error("Export job not found.");
            }
            const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
            const access = assertRouteAccess(ctx.role, "/settings/data-export", {
              id: ctx.userId,
              email: ctx.email,
              schoolId: ctx.schoolId ?? undefined,
            });
            if (!access.allowed) {
              throw new Error("Forbidden: Access denied to archive download.");
            }
            const school = await requireSchool(ctx);
            const meta = await verifyExportReadyForDownload(school.id, jobId, {
              userId: ctx.userId,
              role: ctx.role,
              email: ctx.email,
            });
            reply.header("Content-Type", "application/zip");
            reply.header("Content-Disposition", `attachment; filename="${meta.fileName}"`);
            reply.header("Cache-Control", "no-store");
            reply.header("X-Content-Type-Options", "nosniff");
            if (typeof meta.fileSizeBytes === "number" && meta.fileSizeBytes >= 0) {
              reply.header("Content-Length", String(meta.fileSizeBytes));
            }
            return reply.code(200).send();
          } catch (err: any) {
            const msg = err?.message || "Export download preflight failed";
            return reply.code(mapExportErrStatus(msg)).send({ error: msg });
          }
        },
      ),
    );
  });

  app.get("/api/settings/export-archive/:jobId/download", async (req, reply) => {
    const { jobId } = req.params as { jobId: string };
    const { format } = (req.query || {}) as { format?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            if (!jobId || !EXPORT_UUID_RE.test(jobId)) {
              throw new Error("Export job not found.");
            }
            const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
            const access = assertRouteAccess(ctx.role, "/settings/data-export", {
              id: ctx.userId,
              email: ctx.email,
              schoolId: ctx.schoolId ?? undefined,
            });
            if (!access.allowed) {
              throw new Error("Forbidden: Access denied to archive download.");
            }
            const school = await requireSchool(ctx);
            const actor = {
              userId: ctx.userId,
              role: ctx.role,
              email: ctx.email,
            };

            if (format === "json") {
              const meta = await getExportDownloadUrl(school.id, jobId, actor);
              reply.header("Cache-Control", "no-store");
              return reply.code(200).send(meta);
            }

            const { stream, contentLength, fileName } = await prepareExportDownloadStream(
              school.id,
              jobId,
              actor,
              { auditDownload: true },
            );

            reply.header("Content-Type", "application/zip");
            reply.header("Content-Disposition", `attachment; filename="${fileName}"`);
            reply.header("Cache-Control", "no-store");
            reply.header("X-Content-Type-Options", "nosniff");
            if (typeof contentLength === "number" && contentLength >= 0) {
              reply.header("Content-Length", String(contentLength));
            }
            const nodeStream =
              typeof (stream as any)?.getReader === "function"
                ? Readable.fromWeb(stream as any)
                : stream;
            return reply.code(200).send(nodeStream);
          } catch (err: any) {
            const msg = err?.message || "Failed to download export archive";
            return reply.code(mapExportErrStatus(msg)).send({ error: msg });
          }
        },
      ),
    );
  });

  // ─── HR Payroll EPFO ECR Export REST Endpoint ───────────────────────────────
  app.get("/api/payroll/ecr", async (req, reply) => {
    const { runId } = (req.query || {}) as { runId?: string };
    if (!runId) {
      return reply.code(400).send("Missing runId parameter");
    }

    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua = typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"] : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const result = await exportPfEcrText(runId);
            if (!result.success) {
              return reply.code(result.status).send(result.message);
            }
            reply.header("Content-Type", "text/plain; charset=utf-8");
            reply.header(
              "Content-Disposition",
              `attachment; filename="ECR_EPFO_${result.month}.txt"`,
            );
            return reply.code(200).send(result.content);
          } catch (err: any) {
            const msg = err?.message || "Internal Server Error";
            const status = msg.startsWith("UNAUTHORIZED")
              ? 401
              : msg.startsWith("FORBIDDEN")
                ? 403
                : 500;
            return reply.code(status).send(msg);
          }
        },
      ),
    );
  });

  // ─── Academics Eligible Teachers REST Endpoint ──────────────────────────────
  app.get("/api/academics/eligible-teachers", async (req, reply) => {
    const { class_block, subject_id } = (req.query || {}) as {
      class_block?: string;
      subject_id?: string;
    };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const ctx = await requireAuth([
              "SUPER_ADMIN",
              "SCHOOL_ADMIN",
              "PRINCIPAL",
              "HR_MANAGER",
              "TEACHER",
            ] as const);
            const school = await requireSchool(ctx);
            const data = await getEligibleTeachers(school.id, {
              classBlock: class_block || "all",
              subjectId: subject_id || null,
            });
            return reply.code(200).send(data);
          } catch (err: any) {
            const msg = err?.message || "Failed to fetch eligible teachers";
            const status =
              msg.includes("UNAUTHORIZED") || msg.includes("Unauthorized")
                ? 401
                : msg.includes("FORBIDDEN") || msg.includes("Forbidden")
                  ? 403
                  : 500;
            return reply.code(status).send({ success: false, error: msg });
          }
        },
      ),
    );
  });

  // ─── Finance & Accounting REST Endpoints ────────────────────────────────────
  const toHttpActor = async (): Promise<HttpActor | null> => {
    const live = await getCachedSession();
    if (!live?.user?.id) return null;
    return {
      id: live.user.id,
      role: live.user.role,
      schoolId: live.user.schoolId ?? null,
      email: live.user.email,
    };
  };

  app.post("/api/razorpay/order", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const actor = await toHttpActor();
            const res = await createRazorpayOrderForActor(actor, req.body);
            if (res.headers) {
              for (const [k, v] of Object.entries(res.headers)) {
                reply.header(k, v);
              }
            }
            return reply.code(res.status).send(res.body);
          } catch (err: any) {
            return reply
              .code(500)
              .send({ error: err?.message || "Order creation failed" });
          }
        },
      ),
    );
  });

  app.post("/api/razorpay/verify", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const actor = await toHttpActor();
            const res = await verifyRazorpayPaymentForActor(actor, req.body);
            if (res.headers) {
              for (const [k, v] of Object.entries(res.headers)) {
                reply.header(k, v);
              }
            }
            return reply.code(res.status).send(res.body);
          } catch (err: any) {
            return reply
              .code(500)
              .send({ error: err?.message || "Payment verification failed" });
          }
        },
      ),
    );
  });

  // Scoped raw-body Razorpay webhook (preserves exact wire bytes before JSON.parse for HMAC-SHA256)
  await app.register(async (webhookScope) => {
    webhookScope.addContentTypeParser(
      "application/json",
      { parseAs: "buffer" },
      (_req, body, done) => {
        done(null, body);
      },
    );
    webhookScope.addContentTypeParser(
      "text/plain",
      { parseAs: "buffer" },
      (_req, body, done) => {
        done(null, body);
      },
    );

    webhookScope.post("/api/webhooks/razorpay", async (req, reply) => {
      const ip = getClientIp(req);
      const ua =
        typeof req.headers["user-agent"] === "string"
          ? req.headers["user-agent"]
          : "Razorpay-Webhook";
      return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, async () => {
        try {
          const sigHeader = req.headers["x-razorpay-signature"];
          const eventHeader = req.headers["x-razorpay-event-id"];
          const signature = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader;
          const eventId = Array.isArray(eventHeader) ? eventHeader[0] : eventHeader;
          const rawBody = Buffer.isBuffer(req.body)
            ? req.body
            : typeof req.body === "string"
              ? req.body
              : JSON.stringify(req.body ?? {});
          const res = await handleRazorpayWebhookRaw(rawBody, signature, eventId);
          return reply.code(res.status).send(res.body);
        } catch (err: any) {
          return reply
            .code(500)
            .send({ error: err?.message || "Webhook processing failed" });
        }
      });
    });
  });

  app.get("/api/receipt/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const { inline } = (req.query || {}) as { inline?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const actor = await toHttpActor();
            const result = await generateReceiptPdfForActor(
              actor,
              id,
              inline === "1",
            );
            if (!result.ok) {
              return reply.code(result.status).send({ error: result.error });
            }
            reply.header("Content-Type", "application/pdf");
            reply.header("Content-Disposition", result.contentDisposition);
            reply.header("Cache-Control", "no-store");
            reply.header("X-Content-Type-Options", "nosniff");
            return reply.code(200).send(result.stream);
          } catch (err: any) {
            return reply
              .code(500)
              .send({ error: err?.message || "Failed to generate receipt PDF" });
          }
        },
      ),
    );
  });

  app.get("/api/accounting/export", async (req, reply) => {
    const query = (req.query || {}) as {
      report?: string;
      format?: string;
      startDate?: string;
      endDate?: string;
      accountId?: string;
      bankAccountId?: string;
    };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const exported = await generateAccountingExportForActor(query);
            reply.header("Content-Type", exported.contentType);
            reply.header(
              "Content-Disposition",
              `attachment; filename="${exported.filename}"`,
            );
            reply.header("Cache-Control", "no-store");
            reply.header("X-Content-Type-Options", "nosniff");
            return reply.code(200).send(exported.body);
          } catch (err: any) {
            const msg = err?.message || "Export failed";
            const status =
              msg.includes("UNAUTHORIZED") || msg.includes("Unauthorized")
                ? 401
                : msg.includes("FORBIDDEN") || msg.includes("Forbidden")
                  ? 403
                  : 400;
            return reply.code(status).send({ error: msg });
          }
        },
      ),
    );
  });

  // ─── Transport GPS Routes ──────────────────────────────────────────────────
  app.get("/api/transport/live-ping", async (req, reply) => {
    const query = (req.query || {}) as { vehicleId?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          if (!session?.user?.id) {
            return reply.code(401).send({ error: "Unauthorized" });
          }
          const result = await getLiveGpsPingForActor(
            {
              userId: session.user.id,
              role: session.user.role,
              schoolId: session.user.schoolId,
            },
            query.vehicleId || "",
          );
          if (!result.ok) {
            return reply.code(result.status).send({ error: result.error });
          }
          return reply.code(200).send({
            success: true,
            ping: result.ping,
          });
        },
      ),
    );
  });

  app.post("/api/webhooks/gps-ping", async (req, reply) => {
    const incomingKey =
      typeof req.headers["x-device-api-key"] === "string"
        ? req.headers["x-device-api-key"]
        : undefined;
    const body = (req.body || {}) as {
      vehicleId?: unknown;
      latitude?: unknown;
      longitude?: unknown;
      speed?: unknown;
    };
    const result = await recordDeviceGpsPing(incomingKey, body);
    if (!result.ok) {
      return reply
        .code(result.status)
        .send({ success: false, error: result.error });
    }
    return reply.code(200).send({
      success: true,
      pingId: result.pingId,
      recordedAt: result.recordedAt,
    });
  });

  // ─── Examinations PDF & Bulk Routes ─────────────────────────────────────────
  app.get("/api/admit-cards/:studentId/:examId/pdf", async (req, reply) => {
    const { studentId, examId } = req.params as {
      studentId: string;
      examId: string;
    };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const actor = await toHttpActor();
            const result = await generateAdmitCardPdfForActor(
              actor,
              studentId,
              examId,
            );
            if (!result.ok) {
              return reply.code(result.status).send(result.payload);
            }
            reply.header("Content-Type", "application/pdf");
            reply.header("Content-Disposition", result.contentDisposition);
            reply.header("Cache-Control", "no-store, max-age=0");
            reply.header("X-Content-Type-Options", "nosniff");
            return reply.code(200).send(result.buffer);
          } catch (err: any) {
            return reply
              .code(500)
              .send({ error: err?.message || "Unable to generate Hall Ticket PDF." });
          }
        },
      ),
    );
  });

  app.get("/api/exams/datesheet/:examId/pdf", async (req, reply) => {
    const { examId } = req.params as { examId: string };
    const { classId } = (req.query || {}) as { classId?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const actor = await toHttpActor();
            const result = await generateDatesheetPdfForActor(
              actor,
              examId,
              classId,
            );
            if (!result.ok) {
              return reply.code(result.status).send(result.payload);
            }
            reply.header("Content-Type", "application/pdf");
            reply.header("Content-Disposition", result.contentDisposition);
            reply.header("Cache-Control", "no-store");
            reply.header("X-Content-Type-Options", "nosniff");
            return reply.code(200).send(result.buffer);
          } catch (err: any) {
            return reply
              .code(500)
              .send({ error: err?.message || "Failed to generate datesheet PDF" });
          }
        },
      ),
    );
  });

  app.get("/api/report-cards/:id/download", async (req, reply) => {
    const { id } = req.params as { id: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const actor = await toHttpActor();
            const result = await generateReportCardPdfForActor(actor, id);
            if (!result.ok) {
              return reply.code(result.status).send(result.payload);
            }
            reply.header("Content-Type", "application/pdf");
            reply.header("Content-Disposition", result.contentDisposition);
            reply.header("Cache-Control", "no-store");
            reply.header("X-Content-Type-Options", "nosniff");
            return reply.code(200).send(result.buffer);
          } catch (err: any) {
            return reply
              .code(500)
              .send({ error: err?.message || "Failed to generate report card PDF" });
          }
        },
      ),
    );
  });

  app.post("/api/report-cards/generate-bulk", async (req, reply) => {
    const body = (req.body || {}) as { examId?: string; classId?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const actor = await toHttpActor();
            const result = await enqueueBulkReportCardsForActor(actor, body);
            return reply.code(result.status).send(result.payload);
          } catch (err: any) {
            return reply
              .code(500)
              .send({ error: err?.message || "Failed to enqueue bulk report cards" });
          }
        },
      ),
    );
  });

  app.get("/api/report-cards/generate-bulk", async (req, reply) => {
    const query = (req.query || {}) as { examId?: string; classId?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const actor = await toHttpActor();
            const result = await listBulkReportCardJobsForActor(
              actor,
              query.examId ?? null,
              query.classId ?? null,
            );
            return reply.code(result.status).send(result.payload);
          } catch (err: any) {
            return reply
              .code(500)
              .send({ error: err?.message || "Failed to fetch report card jobs" });
          }
        },
      ),
    );
  });

  // ─── Student & Teacher Feed / Substitution REST Routes ──────────────────────
  app.get("/api/student/feed", async (req, reply) => {
    const query = (req.query || {}) as { studentId?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const result = await getStudentFeedForActor(query.studentId ?? null);
            if (!result) {
              return reply.code(404).send({
                error: "Student profile not linked to this account",
                cards: [],
              });
            }
            return reply.code(200).send(result);
          } catch (err: any) {
            if (err instanceof StudentScopeError) {
              return reply
                .code(err.statusCode || 404)
                .send({ error: err.message });
            }
            const msg = String(err?.message || "Failed to assemble student feed");
            const status = msg.startsWith("UNAUTHORIZED")
              ? 401
              : msg.startsWith("FORBIDDEN")
                ? 403
                : 500;
            return reply.code(status).send({ error: msg });
          }
        },
      ),
    );
  });

  app.get("/api/teacher/feed", async (req, reply) => {
    const query = (req.query || {}) as { previewTeacherId?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const result = await getTeacherFeedForActor(query.previewTeacherId ?? null);
            return reply.code(200).send(result);
          } catch (err: any) {
            const msg = String(err?.message || "Failed to assemble teacher feed");
            const status = msg.startsWith("UNAUTHORIZED")
              ? 401
              : msg.startsWith("FORBIDDEN")
                ? 403
                : 500;
            return reply.code(status).send({ error: msg });
          }
        },
      ),
    );
  });

  app.post("/api/teacher/feed", async (req, reply) => {
    const body = (req.body || {}) as { cardId?: string; cardType?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const result = await dismissTeacherFeedCardForActor(body);
            return reply.code(200).send(result);
          } catch (err: any) {
            const msg = String(err?.message || "Failed to update teacher feed");
            const status = msg.startsWith("UNAUTHORIZED")
              ? 401
              : msg.startsWith("FORBIDDEN")
                ? 403
                : 500;
            return reply.code(status).send({ error: msg });
          }
        },
      ),
    );
  });

  app.post("/api/teacher/substitutions/:id/accept", async (req, reply) => {
    const { id } = req.params as { id: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const result = await acceptSubstitutionForActor(id);
            return reply.code(200).send(result);
          } catch (err: any) {
            const msg = String(err?.message || "Failed to accept substitution");
            const status = msg.startsWith("UNAUTHORIZED")
              ? 401
              : msg.startsWith("FORBIDDEN") || msg.includes("Unauthorized")
                ? 403
                : msg.includes("conflict")
                  ? 400
                  : 500;
            return reply.code(status).send({ error: msg });
          }
        },
      ),
    );
  });

  app.post("/api/teacher/substitutions/:id/decline", async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as { reason?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const result = await declineSubstitutionForActor(id, body.reason);
            return reply.code(200).send(result);
          } catch (err: any) {
            const msg = String(err?.message || "Failed to decline substitution");
            const status = msg.startsWith("UNAUTHORIZED")
              ? 401
              : msg.startsWith("FORBIDDEN") || msg.includes("Unauthorized")
                ? 403
                : 500;
            return reply.code(status).send({ error: msg });
          }
        },
      ),
    );
  });

  // ─── Parent Feed & Bus REST Routes ──────────────────────────────────────────
  app.get("/api/parent/feed", async (req, reply) => {
    const query = (req.query || {}) as { studentId?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const res = await getParentFeedForActor(query.studentId ?? null);
            if (res.status !== 200) {
              return reply.code(res.status).send({ error: res.error });
            }
            return reply.code(200).send({ success: true, cards: res.cards });
          } catch (err: any) {
            const msg = String(err?.message || "Failed to fetch parent feed");
            const status = msg.startsWith("UNAUTHORIZED")
              ? 401
              : msg.startsWith("FORBIDDEN")
                ? 403
                : 500;
            return reply.code(status).send({ error: msg });
          }
        },
      ),
    );
  });

  app.post("/api/parent/feed", async (req, reply) => {
    const body = (req.body || {}) as {
      studentId?: string;
      cardId?: string;
      cardType?: string;
    };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const res = await dismissParentFeedCardForActor(body);
            if (res.status !== 200) {
              return reply.code(res.status).send({ error: res.error });
            }
            return reply
              .code(200)
              .send({ success: true, timestamp: res.timestamp });
          } catch (err: any) {
            const msg = String(err?.message || "Failed to update card status");
            const status = msg.startsWith("UNAUTHORIZED")
              ? 401
              : msg.startsWith("FORBIDDEN")
                ? 403
                : 500;
            return reply.code(status).send({ error: msg });
          }
        },
      ),
    );
  });

  app.get("/api/parent/bus", async (req, reply) => {
    const query = (req.query || {}) as { studentId?: string };
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    const ip = getClientIp(req);
    const ua =
      typeof req.headers["user-agent"] === "string"
        ? req.headers["user-agent"]
        : "SchoolMitra Client";
    return await runWithClientRequestContext({ ipAddress: ip, userAgent: ua }, () =>
      runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        async () => {
          try {
            const res = await getParentBusTrackingForActor(query.studentId ?? null);
            if (res.status !== 200) {
              return reply.code(res.status).send({ error: res.error });
            }
            return reply.code(200).send({ success: true, ...res.data });
          } catch (err: any) {
            const msg = String(err?.message || "Failed to load bus tracking");
            const status = msg.startsWith("UNAUTHORIZED")
              ? 401
              : msg.startsWith("FORBIDDEN")
                ? 403
                : 500;
            return reply.code(status).send({ error: msg });
          }
        },
      ),
    );
  });

  // ─── UDISE+ (SDMS) & Annexure-1 Consent REST Endpoints ──────────────────────
  app.get("/api/compliance/udise-export", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    return await runWithRequestAuthContext(
      { session, rawImpersonationToken: impersonationToken },
      async () => {
        try {
          const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
          const school = await requireSchool(ctx);
          const q = (req.query || {}) as { classId?: string };
          const classId = typeof q.classId === "string" && q.classId.trim() ? q.classId.trim() : null;
          const exported = await generateUdiseSdmsExportCsv(school.id, classId);
          reply.header("Cache-Control", "no-store, private");
          reply.header("Content-Type", "text/csv; charset=utf-8");
          reply.header("Content-Disposition", `attachment; filename="${exported.filename}"`);
          if (exported.schoolUdiseCode) {
            reply.header("X-School-UDISE", exported.schoolUdiseCode);
          }
          return reply.code(200).send(exported.csv);
        } catch (err: any) {
          const msg = String(err?.message || "Export failed");
          const status = msg.startsWith("UNAUTHORIZED") ? 401 : msg.startsWith("FORBIDDEN") ? 403 : 500;
          return reply.code(status).send({ error: msg });
        }
      },
    );
  });

  app.get("/api/students/:id/annexure-1-pdf", async (req, reply) => {
    const { session, impersonationToken } = await resolveVerifiedSession(req);
    return await runWithRequestAuthContext(
      { session, rawImpersonationToken: impersonationToken },
      async () => {
        try {
          const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "PARENT"] as const);
          const school = await requireSchool(ctx);
          const params = (req.params || {}) as { id?: string };
          const studentId = String(params.id || "").trim();
          if (!/^[0-9a-f-]{36}$/i.test(studentId)) {
            return reply.code(400).send({ error: "Invalid student ID." });
          }

          const { withTenant } = await import("../lib/tenant");
          const { students } = await import("@schoolmitra/database/schema");
          const { and, eq, isNull } = await import("drizzle-orm");
          const { assertParentOwnsWard } = await import("../lib/students/parentDigitalConsentService");
          const { downloadBufferFromS3 } = await import("../lib/storage");

          const storedKey = await withTenant(school.id, async (tx) => {
            if (ctx.role === "PARENT") {
              await assertParentOwnsWard(tx, school.id, ctx.userId, studentId);
            }
            const stu = await tx.query.students.findFirst({
              where: and(
                eq(students.id, studentId),
                eq(students.schoolId, school.id),
                isNull(students.deletedAt),
              ),
              columns: { apaarConsentFormUrl: true },
            });
            return stu?.apaarConsentFormUrl ?? null;
          });

          const expectedPrefix = `${school.id}/students/${studentId}/`;
          if (storedKey && storedKey.startsWith(expectedPrefix)) {
            const buf = await downloadBufferFromS3(storedKey);
            if (buf && buf.length > 0) {
              const isPdf = storedKey.toLowerCase().endsWith(".pdf");
              reply.header("Cache-Control", "no-store, private");
              reply.header("X-Content-Type-Options", "nosniff");
              if (isPdf) {
                reply.header("Content-Type", "application/pdf");
                reply.header(
                  "Content-Disposition",
                  `inline; filename="annexure-1-consent-${studentId.slice(0, 8)}.pdf"`,
                );
              } else {
                reply.header("Content-Type", "text/html; charset=utf-8");
                reply.header(
                  "Content-Security-Policy",
                  "default-src 'none'; style-src 'unsafe-inline'",
                );
                reply.header(
                  "Content-Disposition",
                  `inline; filename="annexure-1-consent-${studentId.slice(0, 8)}.html"`,
                );
              }
              return reply.code(200).send(buf);
            }
          }

          const html = await buildAnnexure1FormHtml(school.id, studentId, "both");
          if (!html) {
            return reply.code(404).send({ error: "Student not found." });
          }
          reply.header("Cache-Control", "no-store, private");
          reply.header("X-Content-Type-Options", "nosniff");
          reply.header(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'",
          );
          reply.header("Content-Type", "text/html; charset=utf-8");
          reply.header(
            "Content-Disposition",
            `inline; filename="annexure-1-consent-${studentId.slice(0, 8)}.html"`,
          );
          return reply.code(200).send(html);
        } catch (err: any) {
          const msg = String(err?.message || "Failed to generate Annexure-1 consent form");
          const status = msg.startsWith("UNAUTHORIZED")
            ? 401
            : msg.startsWith("FORBIDDEN")
              ? 403
              : msg.startsWith("NOT_FOUND")
                ? 404
                : 500;
          return reply.code(status).send({ error: msg });
        }
      },
    );
  });

  // ─── Checkpoint 7 REST Routes ──────────────────────────────────────────────
  await registerCheckpoint7Routes(app, {
    resolveVerifiedSession,
    getClientIp,
  });

  // ─── tRPC Adapter (/trpc/*) ─────────────────────────────────────────────────
  await app.register(fastifyTRPCPlugin, {
    prefix: "/trpc",
    trpcOptions: {
      router: appRouter,
      createContext: async ({ req }: { req: FastifyRequest }) => {
        const { session } = await resolveVerifiedSession(req);
        return await createTRPCContext({ req, session });
      },
    },
  });

  return app;
}

async function startHttpServer() {
  try {
    const dotenv = await import("dotenv");
    dotenv.config({ path: ".env" });
    dotenv.config({ path: "../.env", override: false });
  } catch {}

  const app = await buildBackendApp();
  const port = Number(process.env.BACKEND_PORT || process.env.PORT || 4000);
  const host = process.env.HOSTNAME || "0.0.0.0";

  const shutdown = async (signal: string) => {
    console.log(`[BackendHTTP] Received ${signal}, shutting down gracefully...`);
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      console.error("[BackendHTTP] Error during shutdown:", err);
      process.exit(1);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ port, host });
  console.log(`[BackendHTTP] Standalone Fastify server listening on http://${host}:${port}`);
}

const isDirectEntry =
  typeof require !== "undefined" &&
  typeof module !== "undefined" &&
  require.main === module;

if (isDirectEntry || process.env.START_HTTP_SERVER === "true") {
  startHttpServer().catch((err) => {
    console.error("[BackendHTTP] Fatal startup error:", err);
    process.exit(1);
  });
}
