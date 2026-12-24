import crypto from "node:crypto";
import {
  SESSION_COOKIE_NAME,
  verifySessionToken,
  type AuthSession,
} from "./auth/sessionToken";
import { runWithRequestAuthContext } from "./serverAuth";

function parseCookieHeader(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function extractBearerOrCookieToken(req: Request): {
  sessionToken: string | null;
  impersonationToken: string | null;
} {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization");
  const bearer =
    authHeader && authHeader.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length).trim()
      : null;

  const cookies = parseCookieHeader(req.headers.get("cookie"));
  return {
    sessionToken: bearer || cookies[SESSION_COOKIE_NAME] || null,
    impersonationToken: cookies["sm_impersonation"] || null,
  };
}

export function withAuth(
  handler: (
    req: Request,
    session: AuthSession,
  ) => Promise<Response> | Response,
) {
  return async (req: Request) => {
    try {
      const { sessionToken, impersonationToken } = extractBearerOrCookieToken(req);
      const session = await verifySessionToken(sessionToken);
      if (!session?.user?.id) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      return await runWithRequestAuthContext(
        { session, rawImpersonationToken: impersonationToken },
        () => handler(req, session),
      );
    } catch (error: unknown) {
      const errorId = crypto.randomUUID();
      console.error(`[API_AUTH_ERROR] [ID:${errorId}]`, error);
      return Response.json(
        { error: "Internal Server Error", errorId },
        { status: 500 },
      );
    }
  };
}

export function withCronAuth(
  handler: (req: Request) => Promise<Response> | Response,
) {
  return async (req: Request) => {
    try {
      const authHeader = req.headers.get("Authorization");
      const rawSecret = process.env.CRON_SECRET?.trim() || "";
      const secret =
        rawSecret.length > 0
          ? rawSecret
          : process.env.NODE_ENV !== "production"
            ? "dev-cron-secret-fallback"
            : null;

      if (!secret || !authHeader) {
        return Response.json(
          { error: "Unauthorized cron request: valid Bearer token required" },
          { status: 401 },
        );
      }

      const expectedHeader = `Bearer ${secret}`;
      const expBuf = Buffer.from(expectedHeader, "utf8");
      const authBuf = Buffer.from(authHeader, "utf8");
      if (
        expBuf.length !== authBuf.length ||
        !crypto.timingSafeEqual(expBuf, authBuf)
      ) {
        return Response.json(
          { error: "Unauthorized cron request: valid Bearer token required" },
          { status: 401 },
        );
      }

      return await handler(req);
    } catch (error: unknown) {
      const errorId = crypto.randomUUID();
      console.error(`[CRON_AUTH_ERROR] [ID:${errorId}]`, error);
      return Response.json(
        { error: "Internal Server Error", errorId },
        { status: 500 },
      );
    }
  };
}
