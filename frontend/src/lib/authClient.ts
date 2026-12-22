import { authApi, type BackendSessionUser } from "./apiClient";
import {
  clearClientRuntimeCaches,
  setEffectiveSessionScopeOverride,
} from "./clientCacheLifecycle";

export interface SignInCredentialsInput {
  email: string;
  password?: string;
  totpCode?: string;
  demoToken?: string;
}

export type SignInCredentialsResult =
  | { ok: true; user: BackendSessionUser }
  | { ok: false; error: string; message: string };

/**
 * Authenticates directly against Fastify POST /api/auth/login, setting the
 * HttpOnly `schoolmitra_session` and `schoolmitra_refresh` cookies.
 */
export async function signInWithCredentials(
  input: SignInCredentialsInput,
): Promise<SignInCredentialsResult> {
  const res = await authApi.login({
    email: input.email,
    password: input.password ?? "",
    ...(input.totpCode ? { totpCode: input.totpCode } : {}),
    ...(input.demoToken ? { demoToken: input.demoToken } : {}),
  });

  if (res.ok && res.data?.user?.id) {
    return { ok: true, user: res.data.user };
  }

  return {
    ok: false,
    error: res.data?.error || "INVALID_CREDENTIALS",
    message: res.data?.message || "Invalid email or password. Please try again.",
  };
}

export async function getClientSession(): Promise<{ user: BackendSessionUser } | null> {
  const res = await authApi.me();
  if (res.ok && res.data?.user?.id) {
    return { user: res.data.user };
  }
  return null;
}

/**
 * Performs a privacy-hardened logout:
 * 1. Clears in-memory React Query caches, bounded ModulePrep state, and volatile local/session storage.
 * 2. Instructs Service Worker to purge all cached pages and data via CLEAR_AUTH_CACHE.
 * 3. Purges window.caches directly to ensure no authenticated HTML/data lingers on shared devices.
 * 4. Revokes session & clears cookies via Fastify POST /api/auth/logout, then redirects.
 */
export async function secureSignOut(options?: { callbackUrl?: string }) {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const defaultCallback = basePath ? `${basePath}/login` : "/login";
  const callbackUrl = options?.callbackUrl
    ? basePath && !options.callbackUrl.startsWith(basePath)
      ? `${basePath}${options.callbackUrl}`
      : options.callbackUrl
    : defaultCallback;

  setEffectiveSessionScopeOverride(null);

  await clearClientRuntimeCaches({
    purgeServiceWorker: true,
    clearOfflineQueues: true,
  });

  try {
    await authApi.logout();
  } catch {
    // Redirect even if network fails after client cache purge
  }

  if (typeof window !== "undefined" && typeof window.location?.replace === "function") {
    window.location.replace(callbackUrl);
  }
}
