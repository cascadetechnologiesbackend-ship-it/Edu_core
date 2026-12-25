/**
 * Typed Backend HTTP + tRPC Client (Client-Safe & SSR-Safe)
 * - Browser calls use same-origin Next.js proxy (or NEXT_PUBLIC_API_URL) with `credentials: "include"`.
 * - SSR callers can pass `cookieHeader` or use `getBackendServerAuth()` from `@/lib/serverApiClient`.
 */

export interface BackendSessionUser {
  id: string;
  userId?: string;
  email: string;
  name?: string | null;
  schoolId: string | null;
  role: string;
  baseRole?: string;
  image?: string | null;
  isActive?: boolean;
  mustChangePassword?: boolean;
  isDemo?: boolean;
  isImpersonating?: boolean;
  impersonatedBySuperAdminId?: string;
}

export interface BackendSchoolSummary {
  id: string;
  name: string;
  code?: string | null;
  board?: string | null;
  status?: string | null;
  isActive?: boolean;
}

export interface BackendImpersonationState {
  schoolId: string;
  schoolName: string;
  role: "SCHOOL_ADMIN";
  superAdminId: string;
  superAdminEmail: string;
  exp: number;
}

export interface BackendAuthMeResponse {
  user: BackendSessionUser;
  school: BackendSchoolSummary | null;
  impersonation: BackendImpersonationState | null;
}

export function getBackendInternalUrl(): string {
  const raw =
    process.env.BACKEND_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    (process.env.NODE_ENV === "production" ? "" : "http://127.0.0.1:4000");
  if (!raw) {
    throw new Error(
      "FATAL: BACKEND_INTERNAL_URL or NEXT_PUBLIC_API_URL must be configured in production.",
    );
  }
  return raw.replace(/\/+$/, "");
}

export function getBrowserApiBase(): string {
  const explicit = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (explicit) {
    return explicit.replace(/\/+$/, "");
  }
  return (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "");
}

export interface BackendFetchOptions extends Omit<RequestInit, "headers"> {
  headers?: Record<string, string>;
  cookieHeader?: string;
}

let inFlightRefresh: Promise<boolean> | null = null;

async function attemptSilentRefresh(baseUrl: string): Promise<boolean> {
  if (inFlightRefresh) {
    return await inFlightRefresh;
  }
  inFlightRefresh = (async () => {
    try {
      const refreshRes = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: "POST",
        credentials: "include",
      });
      return refreshRes.ok;
    } catch {
      return false;
    } finally {
      inFlightRefresh = null;
    }
  })();
  return await inFlightRefresh;
}

export async function backendFetch<T = unknown>(
  path: string,
  options: BackendFetchOptions = {},
): Promise<{ ok: boolean; status: number; data: T | null }> {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  const isServer = typeof window === "undefined";
  const baseUrl = isServer ? getBackendInternalUrl() : getBrowserApiBase();
  const url = `${baseUrl}${normalizedPath}`;

  const headers: Record<string, string> = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {}),
  };

  delete headers["x-tenant-id"];
  delete headers["x-school-id"];
  delete headers["x-user-id"];
  delete headers["x-role"];

  if (isServer && options.cookieHeader) {
    headers["Cookie"] = options.cookieHeader;
  }

  let res = await fetch(url, {
    ...options,
    headers,
    ...(isServer ? { cache: "no-store" as const } : { credentials: "include" as const }),
  });

  if (
    !isServer &&
    res.status === 401 &&
    !normalizedPath.startsWith("/api/auth/login") &&
    !normalizedPath.startsWith("/api/auth/logout") &&
    !normalizedPath.startsWith("/api/auth/refresh")
  ) {
    const refreshed = await attemptSilentRefresh(baseUrl);
    if (refreshed) {
      res = await fetch(url, {
        ...options,
        headers,
        credentials: "include" as const,
      });
    }
  }

  let data: T | null = null;
  const contentType = res.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      data = (await res.json()) as T;
    } catch {
      data = null;
    }
  }

  return { ok: res.ok, status: res.status, data };
}

export const authApi = {
  async login(payload: {
    email: string;
    password: string;
    totpCode?: string;
    demoToken?: string;
  }) {
    return await backendFetch<{
      user?: BackendSessionUser;
      token?: string;
      error?: string;
      message?: string;
    }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },

  async logout() {
    return await backendFetch<{ success: boolean }>("/api/auth/logout", {
      method: "POST",
    });
  },

  async refresh() {
    return await backendFetch<{ ok?: boolean; error?: string }>("/api/auth/refresh", {
      method: "POST",
    });
  },

  async me(cookieHeader?: string) {
    return await backendFetch<BackendAuthMeResponse>("/api/auth/me", {
      method: "GET",
      ...(cookieHeader !== undefined ? { cookieHeader } : {}),
    });
  },

  async lockout(email: string) {
    return await backendFetch<{ locked: boolean }>(
      `/api/auth/lockout?email=${encodeURIComponent(email)}`,
      { method: "GET" },
    );
  },

  async totpSetup() {
    return await backendFetch<{
      secret?: string;
      qrCodeDataUrl?: string;
      error?: string;
    }>("/api/auth/totp/setup", {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  async totpVerify(code: string) {
    return await backendFetch<{ success?: boolean; error?: string }>(
      "/api/auth/totp/verify",
      {
        method: "POST",
        body: JSON.stringify({ code }),
      },
    );
  },

  async startImpersonation(schoolId: string) {
    return await backendFetch<{
      success?: boolean;
      schoolId?: string;
      schoolName?: string;
      error?: string;
    }>("/api/auth/impersonate", {
      method: "POST",
      body: JSON.stringify({ schoolId }),
    });
  },

  async exitImpersonation() {
    return await backendFetch<{ success: boolean }>("/api/auth/impersonate", {
      method: "DELETE",
    });
  },
};

export async function trpcQuery<T = unknown>(
  procedure: string,
  input?: unknown,
): Promise<T> {
  const qs =
    input !== undefined
      ? `?input=${encodeURIComponent(JSON.stringify({ json: input }))}`
      : "";
  const res = await backendFetch<{ result?: { data?: { json?: T } }; error?: { message?: string } }>(
    `/trpc/${procedure}${qs}`,
    { method: "GET" },
  );
  if (!res.ok || res.data?.error) {
    throw new Error(res.data?.error?.message || `tRPC query ${procedure} failed (${res.status})`);
  }
  return res.data?.result?.data?.json as T;
}

export async function trpcMutation<T = unknown>(
  procedure: string,
  input?: unknown,
): Promise<T> {
  const res = await backendFetch<{ result?: { data?: { json?: T } }; error?: { message?: string } }>(
    `/trpc/${procedure}`,
    {
      method: "POST",
      body: JSON.stringify({ json: input ?? {} }),
    },
  );
  if (!res.ok || res.data?.error) {
    throw new Error(res.data?.error?.message || `tRPC mutation ${procedure} failed (${res.status})`);
  }
  return res.data?.result?.data?.json as T;
}
