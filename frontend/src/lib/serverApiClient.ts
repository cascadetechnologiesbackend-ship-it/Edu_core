import {
  backendFetch,
  getBackendInternalUrl,
  type BackendAuthMeResponse,
} from "./apiClient";

async function resolveSsrCookieHeader(): Promise<string> {
  try {
    const { cookies } = await import("next/headers");
    const store = cookies();
    const pairs = store.getAll().map((c) => `${c.name}=${c.value}`);
    return pairs.join("; ");
  } catch {
    return "";
  }
}

export type BackendServerAuthResult =
  | { status: "authenticated"; auth: BackendAuthMeResponse }
  | { status: "unauthenticated" }
  | { status: "unavailable"; reason: string };

/**
 * Discriminated SSR auth helper separating confirmed 401/403 (unauthenticated)
 * from transient 5xx/network/timeout failures (unavailable) so layouts fail
 * closed with a Retry screen instead of kicking active users to /login.
 */
export async function getBackendServerAuthResult(): Promise<BackendServerAuthResult> {
  try {
    const cookieHeader = await resolveSsrCookieHeader();
    const res = await backendFetch<BackendAuthMeResponse>("/api/auth/me", {
      method: "GET",
      cookieHeader,
    });
    if (res.status === 401 || res.status === 403) {
      return { status: "unauthenticated" };
    }
    if (!res.ok) {
      return {
        status: "unavailable",
        reason: `Upstream auth check returned HTTP ${res.status}`,
      };
    }
    if (!res.data?.user?.id) {
      return { status: "unauthenticated" };
    }
    return { status: "authenticated", auth: res.data };
  } catch (err: unknown) {
    return {
      status: "unavailable",
      reason: err instanceof Error ? err.message : "Backend auth service unreachable",
    };
  }
}

/**
 * SSR layout helper returning authenticated user, active school, and impersonation
 * state strictly verified by Fastify `/api/auth/me` (forwards ONLY incoming Cookie).
 */
export async function getBackendServerAuth(): Promise<BackendAuthMeResponse | null> {
  const result = await getBackendServerAuthResult();
  return result.status === "authenticated" ? result.auth : null;
}

/**
 * Proxies incoming Next.js Route Handler requests cleanly to Fastify,
 * forwarding ONLY verified Cookie/Authorization/Content-Type headers and rewriting
 * Set-Cookie Path attributes when deployed under a non-root basePath.
 */
export async function proxyBackendRequest(
  req: Request,
  targetPath: string,
): Promise<Response> {
  const reqUrl = new URL(req.url);
  const backendUrl = `${getBackendInternalUrl()}${targetPath}${reqUrl.search}`;

  const forwardHeaders = new Headers();
  const cookie = req.headers.get("cookie");
  if (cookie) forwardHeaders.set("cookie", cookie);
  const authorization = req.headers.get("authorization");
  if (authorization) forwardHeaders.set("authorization", authorization);
  const contentType = req.headers.get("content-type");
  if (contentType) forwardHeaders.set("content-type", contentType);
  const userAgent = req.headers.get("user-agent");
  if (userAgent) forwardHeaders.set("user-agent", userAgent);
  const xff = req.headers.get("x-forwarded-for") || req.headers.get("x-real-ip");
  if (xff) forwardHeaders.set("x-forwarded-for", xff);
  const rzpSig = req.headers.get("x-razorpay-signature");
  if (rzpSig) forwardHeaders.set("x-razorpay-signature", rzpSig);
  const rzpEventId = req.headers.get("x-razorpay-event-id");
  if (rzpEventId) forwardHeaders.set("x-razorpay-event-id", rzpEventId);
  const healthToken = req.headers.get("x-health-token");
  if (healthToken) forwardHeaders.set("x-health-token", healthToken);
  const hubSig = req.headers.get("x-hub-signature-256");
  if (hubSig) forwardHeaders.set("x-hub-signature-256", hubSig);
  const waSig = req.headers.get("x-wa-signature");
  if (waSig) forwardHeaders.set("x-wa-signature", waSig);

  const method = req.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  const body = hasBody ? await req.arrayBuffer() : undefined;

  const upstream = await fetch(backendUrl, {
    method,
    headers: forwardHeaders,
    ...(body ? { body } : {}),
    cache: "no-store",
  });

  const responseHeaders = new Headers();
  const upstreamCt = upstream.headers.get("content-type");
  if (upstreamCt) responseHeaders.set("content-type", upstreamCt);
  const contentDisposition = upstream.headers.get("content-disposition");
  if (contentDisposition) responseHeaders.set("content-disposition", contentDisposition);
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) responseHeaders.set("content-length", contentLength);
  const xContentTypeOptions = upstream.headers.get("x-content-type-options");
  if (xContentTypeOptions) responseHeaders.set("x-content-type-options", xContentTypeOptions);
  const csp = upstream.headers.get("content-security-policy");
  if (csp) responseHeaders.set("content-security-policy", csp);
  const cacheControl = upstream.headers.get("cache-control");
  if (cacheControl) {
    responseHeaders.set("cache-control", cacheControl);
  } else {
    responseHeaders.set("cache-control", "private, no-store, no-cache, must-revalidate");
  }

  const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");
  const getSetCookie = (upstream.headers as Headers & { getSetCookie?: () => string[] })
    .getSetCookie;
  const setCookies =
    typeof getSetCookie === "function"
      ? getSetCookie.call(upstream.headers)
      : upstream.headers.get("set-cookie")
        ? [upstream.headers.get("set-cookie")!]
        : [];

  for (const rawCookie of setCookies) {
    const adjusted =
      basePath && rawCookie.includes("Path=/api/auth/refresh")
        ? rawCookie.replace("Path=/api/auth/refresh", `Path=${basePath}/api/auth/refresh`)
        : rawCookie;
    responseHeaders.append("set-cookie", adjusted);
  }

  const payload = await upstream.arrayBuffer();
  return new Response(payload, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

/**
 * SSR helper for Server Components to call Fastify tRPC queries forwarding ONLY
 * incoming verified request cookies.
 */
export async function serverTrpcQuery<T = unknown>(
  procedure: string,
  input?: unknown,
  cookieHeader?: string,
): Promise<T> {
  const cookies = cookieHeader ?? (await resolveSsrCookieHeader());
  const qs =
    input !== undefined
      ? `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`
      : "";
  const res = await backendFetch<{
    result?: { data?: { json?: T } };
    error?: { message?: string };
  }>(`/trpc/${procedure}${qs}`, {
    method: "GET",
    cookieHeader: cookies,
  });
  if (!res.ok || res.data?.error) {
    throw new Error(
      res.data?.error?.message ||
        `Server tRPC query ${procedure} failed (${res.status})`,
    );
  }
  return res.data?.result?.data?.json as T;
}

/**
 * SSR helper for Server Components to call Fastify tRPC mutations forwarding ONLY
 * incoming verified request cookies.
 */
export async function serverTrpcMutation<T = unknown>(
  procedure: string,
  input?: unknown,
  cookieHeader?: string,
): Promise<T> {
  const cookies = cookieHeader ?? (await resolveSsrCookieHeader());
  const res = await backendFetch<{
    result?: { data?: { json?: T } };
    error?: { message?: string };
  }>(`/trpc/${procedure}`, {
    method: "POST",
    body: JSON.stringify({ json: input ?? {} }),
    cookieHeader: cookies,
  });
  if (!res.ok || res.data?.error) {
    throw new Error(
      res.data?.error?.message ||
        `Server tRPC mutation ${procedure} failed (${res.status})`,
    );
  }
  return res.data?.result?.data?.json as T;
}

export const getBackendServerSession = getBackendServerAuth;
