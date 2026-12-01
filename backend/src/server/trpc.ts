import { initTRPC, TRPCError } from "@trpc/server";
import type { NextRequest } from "next/server";
import { db } from "@/db";
import superjson from "superjson";
import { ZodError } from "zod";
import type { Session } from "next-auth";
import type { Role } from "@schoolmitra/validators";

// ─── Context ─────────────────────────────────────────────────────────────────

export interface TRPCContext {
  db: typeof db;
  session: Session | null;
  req: NextRequest;
  ip: string;
  userAgent: string;
}

export async function createTRPCContext({
  req,
  session,
}: {
  req: NextRequest;
  session: Session | null;
}): Promise<TRPCContext> {
  const ip =
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    req.headers.get("x-real-ip") ??
    "unknown";
  const userAgent = req.headers.get("user-agent") ?? "unknown";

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

import { checkRateLimit, RATE_LIMITS } from "@/lib/rateLimiter";
import { trpcLogger } from "@/lib/logger";

/**
 * Logging middleware — PII-safe structured logging.
 * NEVER logs PII field values.
 */
const timingMiddleware = t.middleware(async ({ ctx, next, path }) => {
  const start = Date.now();
  const requestId = ctx.req?.headers?.get("x-request-id") || crypto.randomUUID();
  try {
    const result = await next();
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
const rateLimitMiddleware = t.middleware(async ({ ctx, next, path }) => {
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

import { withTenant, withPlatformContext } from "@/lib/tenant";
import { sql } from "drizzle-orm";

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

  const session = ctx.session as Session & {
    user: NonNullable<Session["user"]>;
  };
  const schoolId = session.user.schoolId;
  const role = session.user.role;

  let rawImpCookie: string | undefined;
  try {
    rawImpCookie = ctx.req?.cookies?.get?.("sm_impersonation")?.value;
    if (!rawImpCookie) {
      const { cookies } = await import("next/headers");
      rawImpCookie = cookies().get("sm_impersonation")?.value;
    }
  } catch {}

  if (rawImpCookie) {
    const { validateImpersonationTokenForUser } = await import("@/lib/serverAuth");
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
      const impersonatedSession = {
        ...session,
        user: {
          ...session.user,
          schoolId: impCheck.state.schoolId,
          role: "SCHOOL_ADMIN",
          isImpersonating: true,
          impersonatedBySuperAdminId: session.user.id,
        },
      };
      return await withTenant(impCheck.state.schoolId, async (tx) => {
        return next({
          ctx: {
            ...ctx,
            session: impersonatedSession,
            db: tx as any,
          },
        });
      });
    }
  }

  if (schoolId) {
    return await withTenant(schoolId, async (tx) => {
      return next({
        ctx: {
          ...ctx,
          session,
          db: tx as any,
        },
      });
    });
  }

  if (role === "SUPER_ADMIN") {
    // Non-impersonated SUPER_ADMIN: platform read-only cross-tenant access via PLATFORM_ADMIN
    return await withPlatformContext(async (tx) => {
      return next({
        ctx: {
          ...ctx,
          session,
          db: tx as any,
        },
      });
    });
  }

  return next({
    ctx: {
      ...ctx,
      session,
    },
  });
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
    let isImpersonating = Boolean((ctx.session.user as any).isImpersonating);

    // Check if SUPER_ADMIN has an impersonation cookie when middleware is composed standalone
    if (userRole === "SUPER_ADMIN") {
      let impCookie = ctx.req?.cookies?.get?.("sm_impersonation")?.value;
      if (!impCookie) {
        try {
          const { cookies } = await import("next/headers");
          impCookie = cookies().get("sm_impersonation")?.value;
        } catch {}
      }
      if (impCookie) {
        const { validateImpersonationTokenForUser } = await import("@/lib/serverAuth");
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

/** Accountant procedure */
export const accountantProcedure = t.procedure
  .use(timingMiddleware)
  .use(rateLimitMiddleware)
  .use(isAuthed)
  .use(withRole(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "ACCOUNTANT"]));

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
