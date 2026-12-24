import crypto from "node:crypto";
import { initTRPC, TRPCError } from "@trpc/server";
import { db } from "@schoolmitra/database";
import superjson from "superjson";
import { ZodError } from "zod";
import type { Role } from "@schoolmitra/validators";
import type { AuthSession } from "@/lib/auth/sessionToken";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rateLimiter";
import { trpcLogger } from "@/lib/logger";
import { withTenant, withPlatformContext } from "@schoolmitra/database/tenant";
import {
  runWithRequestAuthContext,
  validateImpersonationTokenForUser,
} from "../lib/serverAuth";
import { runWithClientRequestContext } from "../lib/requestContext";

// ─── Request & Context Helpers (Framework-Agnostic) ──────────────────────────

export interface TRPCRequestLike {
  headers: Headers | Record<string, string | string[] | undefined>;
  cookies?:
    | Record<string, string | undefined>
    | { get?(name: string): { value: string } | undefined };
}

function getHeaderValue(
  headers: TRPCRequestLike["headers"] | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === "function") {
    return (headers as Headers).get(name) ?? undefined;
  }
  const rec = headers as Record<string, string | string[] | undefined>;
  const raw = rec[name] ?? rec[name.toLowerCase()];
  return Array.isArray(raw) ? raw[0] : raw;
}

function getCookieValue(
  req: TRPCRequestLike | undefined,
  name: string,
): string | undefined {
  if (!req) return undefined;
  const cookiesObj = req.cookies as any;
  if (cookiesObj) {
    if (typeof cookiesObj.get === "function") {
      const val = cookiesObj.get(name)?.value;
      if (val) return val;
    } else if (typeof cookiesObj[name] === "string") {
      return cookiesObj[name];
    }
  }
  const rawCookieHeader = getHeaderValue(req.headers, "cookie");
  if (!rawCookieHeader) return undefined;
  for (const part of rawCookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      const v = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(v);
      } catch {
        return v;
      }
    }
  }
  return undefined;
}

export interface TRPCContext {
  db: typeof db;
  session: AuthSession | null;
  req: TRPCRequestLike;
  ip: string;
  userAgent: string;
}

export async function createTRPCContext({
  req,
  session,
}: {
  req: TRPCRequestLike;
  session: AuthSession | null;
}): Promise<TRPCContext> {
  const forwarded = getHeaderValue(req.headers, "x-forwarded-for");
  const realIp = getHeaderValue(req.headers, "x-real-ip");
  const ip = forwarded?.split(",")[0]?.trim() ?? realIp ?? "unknown";
  const userAgent = getHeaderValue(req.headers, "user-agent") ?? "unknown";

  return {
    db,
    session,
    req,
    ip,
    userAgent,
  };
}

// ─── tRPC Initialisation ──────────────────────────────────────────────────────

const t = initTRPC.context<TRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    };
  },
});

// ─── Router / Procedure builders ─────────────────────────────────────────────

export const createTRPCRouter = t.router;
export const createCallerFactory = t.createCallerFactory;

/**
 * Logging middleware — PII-safe structured logging.
 * NEVER logs PII field values.
 */
const timingMiddleware = t.middleware(async ({ ctx, next, path }) => {
  const start = Date.now();
  const requestId =
    getHeaderValue(ctx.req?.headers, "x-request-id") || crypto.randomUUID();
  const rawImpCookie = getCookieValue(ctx.req, "sm_impersonation") ?? null;
  try {
    const result = await runWithClientRequestContext(
      { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      () =>
        runWithRequestAuthContext(
          { session: ctx.session ?? null, rawImpersonationToken: rawImpCookie },
          () => next(),
        ),
    );
    const durationMs = Date.now() - start;

    trpcLogger.info({
      requestId,
      path,
      durationMs,
      timestamp: new Date().toISOString(),
      schoolId: ctx.session?.user?.schoolId || null,
      role: ctx.session?.user?.role || "ANONYMOUS",
    });

    return result;
  } catch (error: any) {
    const durationMs = Date.now() - start;
    trpcLogger.error({
      requestId,
      path,
      durationMs,
      timestamp: new Date().toISOString(),
      schoolId: ctx.session?.user?.schoolId || null,
      errorCode: error?.code || "INTERNAL_SERVER_ERROR",
      errorMessage: error?.message || "Unknown error",
    });
    throw error;
  }
});

/**
 * Rate Limiting Middleware
 */
const rateLimitMiddleware = t.middleware(async ({ ctx, next }) => {
  if (process.env.NODE_ENV !== "development") {
    const isAuth = !!ctx.session?.user?.id;
    const limits = isAuth
      ? RATE_LIMITS.AUTHENTICATED
      : RATE_LIMITS.UNAUTHENTICATED;
    const key = isAuth
      ? `ratelimit:user:${ctx.session!.user!.id}`
      : `ratelimit:ip:${ctx.ip}`;

    const allowed = await checkRateLimit(key, limits.max, limits.windowMs);

    if (!allowed) {
      throw new TRPCError({
        code: "TOO_MANY_REQUESTS",
        message: "Rate limit exceeded. Please try again later.",
      });
    }
  }
  return next({ ctx });
});

/**
 * Auth middleware — ensures user is authenticated and sets PostgreSQL session RLS context (S5-T2, S6-T2).
 * - For tenant users (schoolId set): runs within withTenant(schoolId) setting app.current_school_id
 * - For impersonating SUPER_ADMINs: runs within withTenant(impersonatedSchoolId) setting tenant context
 * - For global super-admins (non-impersonated): runs within withPlatformContext() setting app.current_role = 'PLATFORM_ADMIN'
 */
const isAuthed = t.middleware(async ({ ctx, next }) => {
  if (!ctx.session?.user) {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "You must be logged in to perform this action.",
    });
  }

  const session = ctx.session;
  const schoolId = session.user.schoolId;
  const role = session.user.role;
  const rawImpCookie = getCookieValue(ctx.req, "sm_impersonation");

  if (rawImpCookie) {
    const impCheck = await validateImpersonationTokenForUser(rawImpCookie, {
      id: session.user.id ?? "",
      role: String(role || ""),
    });
    if (impCheck.status === "invalid") {
      throw new TRPCError({
        code: "UNAUTHORIZED",
        message: impCheck.reason,
      });
    }
    if (impCheck.status === "active") {
      const impersonatedSession: AuthSession = {
        ...session,
        user: {
          ...session.user,
          schoolId: impCheck.state.schoolId,
          role: "SCHOOL_ADMIN",
          isImpersonating: true,
          impersonatedBySuperAdminId: session.user.id,
        },
      };
      return await runWithClientRequestContext(
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
        () =>
          runWithRequestAuthContext(
            { session, rawImpersonationToken: rawImpCookie },
            () =>
              withTenant(impCheck.state.schoolId, async (tx) => {
                return next({
                  ctx: {
                    ...ctx,
                    session: impersonatedSession,
                    db: tx as any,
                  },
                });
              }),
          ),
      );
    }
  }

  if (schoolId) {
    return await runWithClientRequestContext(
      { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      () =>
        runWithRequestAuthContext(
          { session, rawImpersonationToken: rawImpCookie ?? null },
          () =>
            withTenant(schoolId, async (tx) => {
              return next({
                ctx: {
                  ...ctx,
                  session,
                  db: tx as any,
                },
              });
            }),
        ),
    );
  }

  if (role === "SUPER_ADMIN") {
    return await runWithClientRequestContext(
      { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      () =>
        runWithRequestAuthContext(
          { session, rawImpersonationToken: null },
          () =>
            withPlatformContext(async (tx) => {
              return next({
                ctx: {
                  ...ctx,
                  session,
                  db: tx as any,
                },
              });
            }),
        ),
    );
  }

  return await runWithClientRequestContext(
    { ipAddress: ctx.ip, userAgent: ctx.userAgent },
    () =>
      runWithRequestAuthContext({ session, rawImpersonationToken: null }, () =>
        next({
          ctx: {
            ...ctx,
            session,
          },
        }),
      ),
  );
});

/**
 * Role-based access control middleware factory.
 * Usage: withRole(["SCHOOL_ADMIN", "PRINCIPAL"])
 */
export function withRole(allowedRoles: readonly Role[]) {
  return t.middleware(async ({ ctx, next }) => {
    if (!ctx.session?.user) {
      throw new TRPCError({ code: "UNAUTHORIZED" });
    }

    const userRole = ctx.session.user.role as Role | undefined;
    let effectiveRole = userRole;
    let isImpersonating = Boolean(ctx.session.user.isImpersonating);

    if (userRole === "SUPER_ADMIN") {
      const impCookie = getCookieValue(ctx.req, "sm_impersonation");
      if (impCookie) {
        const impCheck = await validateImpersonationTokenForUser(impCookie, {
          id: ctx.session.user.id ?? "",
          role: userRole,
        });
        if (impCheck.status === "invalid") {
          throw new TRPCError({
            code: "UNAUTHORIZED",
            message: impCheck.reason,
          });
        }
        if (impCheck.status === "active") {
          effectiveRole = "SCHOOL_ADMIN" as Role;
          isImpersonating = true;
        }
      }
    }

    if (isImpersonating && !allowedRoles.includes(effectiveRole!)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Platform SUPER_ADMIN actions are blocked while impersonating a school.",
      });
    }

    if (!effectiveRole || !allowedRoles.includes(effectiveRole)) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: `Access denied. Required roles: ${allowedRoles.join(", ")}`,
      });
    }

    return next({ ctx });
  });
}

// ─── Procedure exports ────────────────────────────────────────────────────────

/** Public procedure — no auth required */
export const publicProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware);

/** Protected procedure — requires authentication */
export const protectedProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed);

/** Admin procedure — Super Admin or School Admin only */
export const adminProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN"]));

/** Principal procedure — Principal, School Admin, Super Admin */
export const principalProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]));

/** Exam Coordinator procedure — Super Admin, School Admin, Principal, Exam Coordinator */
export const examCoordinatorProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "EXAM_COORDINATOR"]));

/** HR procedure — HR Manager access */
export const hrProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "HR_MANAGER"]));

/** Librarian procedure */
export const librarianProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "LIBRARIAN"]));

/** Transport Manager procedure */
export const transportManagerProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TRANSPORT_MANAGER"]));

/** Accountant procedure (legacy alias — prefer financeReadProcedure / financeWriteProcedure) */
export const accountantProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "ACCOUNTANT"]));

/** Finance read-only oversight procedure (includes Principal) */
export const financeReadProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "ACCOUNTANT"]));

/** Finance write/collection procedure (excludes Principal per Separation of Duties) */
export const financeWriteProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"]));

/** Teacher procedure */
export const teacherProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"]));

/** Parent procedure */
export const parentProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["PARENT"]));

/** Student procedure (student dashboard, profile & student-only mutations) */
export const studentProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["STUDENT", "SCHOOL_ADMIN", "SUPER_ADMIN"]));

/** Student OR verified Parent ward read-only procedure (service verifies parent_student_links) */
export const studentOrParentWardProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["STUDENT", "PARENT", "SCHOOL_ADMIN", "SUPER_ADMIN", "PRINCIPAL"]));

/** Driver / Transport operations procedure */
export const driverProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["DRIVER", "TRANSPORT_MANAGER", "SCHOOL_ADMIN", "SUPER_ADMIN"]));

/** Super Admin platform procedure — strictly SUPER_ADMIN without active impersonation */
export const superAdminProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN"]));
