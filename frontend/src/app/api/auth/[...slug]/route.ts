import { NextResponse, type NextRequest } from "next/server";
import { proxyBackendRequest } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

const SAFE_AUTH_ERROR_RE = /^[a-zA-Z0-9_.-]{1,64}$/;

function buildLegacyAuthLoginRedirect(req: NextRequest): NextResponse {
  const basePath = req.nextUrl.basePath || "";
  const forwardedHost = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const forwardedProto =
    req.headers.get("x-forwarded-proto") ||
    (req.nextUrl.protocol ? req.nextUrl.protocol.replace(":", "") : "http");
  const origin = forwardedHost ? `${forwardedProto}://${forwardedHost}` : req.nextUrl.origin;

  const target = new URL(`${basePath}/login`, origin);
  const rawError = req.nextUrl.searchParams.get("error")?.trim();
  if (rawError && SAFE_AUTH_ERROR_RE.test(rawError)) {
    target.searchParams.set("error", rawError);
  }
  return NextResponse.redirect(target);
}

async function handleProxy(
  req: NextRequest,
  context: { params: { slug?: string[] } },
) {
  const segments = context.params?.slug ?? [];
  const joined = segments.join("/").toLowerCase();
  if (req.method === "GET" && (joined === "error" || joined === "signin")) {
    return buildLegacyAuthLoginRedirect(req);
  }
  const targetPath = `/api/auth/${segments.join("/")}`;
  return await proxyBackendRequest(req, targetPath);
}

export async function GET(req: NextRequest, context: { params: { slug?: string[] } }) {
  return await handleProxy(req, context);
}

export async function POST(req: NextRequest, context: { params: { slug?: string[] } }) {
  return await handleProxy(req, context);
}

export async function PUT(req: NextRequest, context: { params: { slug?: string[] } }) {
  return await handleProxy(req, context);
}

export async function PATCH(req: NextRequest, context: { params: { slug?: string[] } }) {
  return await handleProxy(req, context);
}

export async function DELETE(req: NextRequest, context: { params: { slug?: string[] } }) {
  return await handleProxy(req, context);
}
