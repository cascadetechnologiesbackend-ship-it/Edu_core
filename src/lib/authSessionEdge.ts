import { jwtVerify } from "jose";
import { ROLE_CONFIGS, type UserRole } from "./roleConfig";

export const SESSION_COOKIE_NAME = "schoolmitra_session";
export const REFRESH_COOKIE_NAME = "schoolmitra_refresh";
export const IMPERSONATION_COOKIE_NAME = "sm_impersonation";

export interface VerifiedJwtUser {
  id: string;
  userId: string;
  email: string;
  name?: string | null;
  schoolId: string | null;
  role: string;
  mustChangePassword?: boolean;
  sessionVersion?: number;
  isDemo?: boolean;
  isActive?: boolean;
}

export interface VerifiedJwtSession {
  user: VerifiedJwtUser;
}

function getEdgeJwtSecret(): Uint8Array {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) {
    if (process.env.NEXT_PHASE === "phase-production-build") {
      return new TextEncoder().encode("dummy-build-time-secret-at-least-32-chars-long");
    }
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "FATAL: AUTH_SECRET or NEXTAUTH_SECRET is required in production environment to prevent session forgery.",
      );
    }
    return new TextEncoder().encode("default-schoolmitra-auth-secret-key-32chars-min-len");
  }
  return new TextEncoder().encode(secret);
}

/**
 * Edge- and Node-compatible JWT verification for the Fastify-issued
 * `schoolmitra_session` HttpOnly cookie. Zero NextAuth / DB / Redis dependencies.
 */
export async function verifySessionJwt(
  token: string | undefined | null,
): Promise<VerifiedJwtSession | null> {
  if (!token || typeof token !== "string" || token.trim().length === 0) {
    return null;
  }

  try {
    const { payload } = await jwtVerify(token, getEdgeJwtSecret(), {
      algorithms: ["HS512", "HS256"],
    });

    const userId =
      typeof payload.sub === "string" && payload.sub
        ? payload.sub
        : typeof payload.id === "string"
          ? payload.id
          : "";

    if (
      !userId ||
      typeof payload.email !== "string" ||
      typeof payload.role !== "string"
    ) {
      return null;
    }

    return {
      user: {
        id: userId,
        userId,
        email: payload.email,
        name: typeof payload.name === "string" ? payload.name : null,
        schoolId: typeof payload.schoolId === "string" ? payload.schoolId : null,
        role: payload.role,
        mustChangePassword: Boolean(payload.mustChangePassword),
        sessionVersion: typeof payload.sessionVersion === "number" ? payload.sessionVersion : 1,
        isDemo: Boolean(payload.isDemo),
        isActive: true,
      },
    };
  } catch {
    return null;
  }
}

export type MiddlewareAuthDecision =
  | { action: "allow" }
  | { action: "redirect"; location: string }
  | { action: "unauthorized" };

/**
 * Pure route access evaluator used by `src/middleware.ts` and unit tests.
 */
export function evaluateMiddlewareRequest(params: {
  pathname: string;
  session: VerifiedJwtSession | null;
}): MiddlewareAuthDecision {
  const { pathname, session } = params;

  const isStaticAsset =
    /\.(ico|png|jpg|jpeg|svg|webp|gif|css|js|woff2?|ttf|eot|map|txt|json|webmanifest)$/i.test(
      pathname,
    ) || pathname === "/manifest.json";

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api/auth") ||
    pathname.startsWith("/trpc") ||
    isStaticAsset
  ) {
    return { action: "allow" };
  }

  if (
    pathname.startsWith("/api/webhooks") ||
    pathname.startsWith("/api/health") ||
    pathname.startsWith("/api/version") ||
    pathname.startsWith("/api/telemetry") ||
    pathname.startsWith("/api/pincode") ||
    pathname.startsWith("/api/demo")
  ) {
    return { action: "allow" };
  }

  const isPublicRoute =
    pathname === "/" ||
    pathname.startsWith("/onboard") ||
    pathname.startsWith("/api/onboard") ||
    pathname.startsWith("/apply") ||
    pathname.startsWith("/api/apply") ||
    pathname.startsWith("/verify-tc") ||
    pathname.startsWith("/api/verify-tc");

  if (isPublicRoute) {
    return { action: "allow" };
  }

  const isLoggedIn = Boolean(session?.user?.id);
  const mustChangePassword = Boolean(session?.user?.mustChangePassword);
  const isForcePasswordRoute = pathname.startsWith("/force-password-change");
  const userRole = session?.user?.role as UserRole | undefined;
  const defaultDashboard = (userRole && ROLE_CONFIGS[userRole]?.defaultDashboard) || "/dashboard";

  if (isLoggedIn && mustChangePassword) {
    if (!isForcePasswordRoute && !pathname.startsWith("/api") && !pathname.startsWith("/_next")) {
      return { action: "redirect", location: "/force-password-change" };
    }
  }

  if (isLoggedIn && !mustChangePassword && isForcePasswordRoute) {
    return { action: "redirect", location: defaultDashboard };
  }

  const isAuthRoute =
    pathname.startsWith("/login") ||
    pathname.startsWith("/forgot-password") ||
    pathname.startsWith("/claim-account") ||
    pathname.startsWith("/claim-student-account");

  if (isAuthRoute) {
    return { action: "allow" };
  }

  if (!isLoggedIn) {
    if (pathname.startsWith("/api")) {
      return { action: "unauthorized" };
    }
    return { action: "redirect", location: "/login" };
  }

  return { action: "allow" };
}
