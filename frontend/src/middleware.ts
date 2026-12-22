import { NextResponse, type NextRequest } from "next/server";
import {
  SESSION_COOKIE_NAME,
  evaluateMiddlewareRequest,
  verifySessionJwt,
} from "@/lib/authSessionEdge";

// Edge-safe per-IP sliding window guard for public abuse targets (DDoS/brute-force defense)
const edgeRateMap = new Map<string, number[]>();
const EDGE_WINDOW_MS = 60_000;
const EDGE_SENSITIVE_LIMIT = 40;

function isEdgeRateLimited(ip: string, bucket: string, limit: number): boolean {
  const now = Date.now();
  const key = `${bucket}:${ip}`;
  const valid = (edgeRateMap.get(key) || []).filter((t) => t > now - EDGE_WINDOW_MS);
  if (valid.length >= limit) {
    return true;
  }
  valid.push(now);
  edgeRateMap.set(key, valid);
  if (edgeRateMap.size > 10_000) {
    edgeRateMap.clear();
  }
  return false;
}

function buildNormalizedRedirectUrl(
  targetPath: string,
  req: NextRequest,
  basePath: string,
  includeCallbackUrl?: string,
): URL {
  const forwardedHost = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const forwardedProto =
    req.headers.get("x-forwarded-proto") ||
    (req.nextUrl.protocol ? req.nextUrl.protocol.replace(":", "") : "http");

  const fullPath =
    basePath && !targetPath.startsWith(basePath) ? `${basePath}${targetPath}` : targetPath;

  const baseOrigin = forwardedHost
    ? `${forwardedProto}://${forwardedHost}`
    : req.nextUrl.origin;

  const redirectUrl = new URL(fullPath, baseOrigin);

  if (includeCallbackUrl && targetPath === "/login") {
    const cbFull =
      basePath && !includeCallbackUrl.startsWith(basePath)
        ? `${basePath}${includeCallbackUrl}`
        : includeCallbackUrl;
    if (cbFull && !cbFull.includes("/login")) {
      redirectUrl.searchParams.set("callbackUrl", new URL(cbFull, baseOrigin).toString());
    }
  }

  return redirectUrl;
}

export default async function middleware(req: NextRequest) {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const rawPath = req.nextUrl.pathname;
  const pathname =
    basePath && rawPath.startsWith(basePath)
      ? rawPath.slice(basePath.length) || "/"
      : rawPath;

  const isSensitivePublicPost =
    req.method === "POST" &&
    (pathname.startsWith("/api/auth/login") ||
      pathname.startsWith("/api/auth/callback") ||
      pathname.startsWith("/api/onboard") ||
      pathname.startsWith("/onboard") ||
      pathname.startsWith("/claim-account") ||
      pathname.startsWith("/claim-student-account") ||
      pathname.startsWith("/api/verify-tc") ||
      pathname.startsWith("/api/apply"));

  if (isSensitivePublicPost) {
    const clientIp =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      "unknown";
    if (isEdgeRateLimited(clientIp, pathname.split("/")[1] || "pub", EDGE_SENSITIVE_LIMIT)) {
      return NextResponse.json(
        { error: "Too many requests. Please slow down and try again shortly." },
        { status: 429, headers: { "Retry-After": "60" } },
      );
    }
  }

  if (pathname.startsWith("/api/auth") || pathname.startsWith("/trpc")) {
    return NextResponse.next();
  }

  const start = performance.now();
  const rawSessionToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const session = await verifySessionJwt(rawSessionToken);
  const decision = evaluateMiddlewareRequest({ pathname, session });
  const durationMs = Math.round((performance.now() - start) * 100) / 100;
  const timingHeader = `auth;dur=${durationMs};desc="Auth Gateway"`;

  if (decision.action === "unauthorized") {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Server-Timing": timingHeader } },
    );
  }

  if (decision.action === "redirect") {
    const callbackTarget =
      decision.location === "/login"
        ? `${pathname}${req.nextUrl.search || ""}`
        : undefined;
    const redirectUrl = buildNormalizedRedirectUrl(
      decision.location,
      req,
      basePath,
      callbackTarget,
    );
    const res = NextResponse.redirect(redirectUrl);
    res.headers.set("Server-Timing", timingHeader);
    return res;
  }

  const res = NextResponse.next();
  res.headers.set("Server-Timing", timingHeader);
  return res;
}

export const config = {
  matcher: ["/((?!api/auth|trpc|api/trpc|_next/static|_next/image|favicon.ico|manifest.json|icon.svg).*)"],
};
