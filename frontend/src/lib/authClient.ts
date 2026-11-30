import { signOut } from "next-auth/react";
import { clearClientRuntimeCaches } from "./clientCacheLifecycle";

/**
 * Performs a privacy-hardened logout:
 * 1. Clears in-memory React Query caches, bounded ModulePrep state, and volatile local/session storage.
 * 2. Instructs Service Worker to purge all cached pages and data via CLEAR_AUTH_CACHE.
 * 3. Purges window.caches directly to ensure no authenticated HTML/data lingers on shared devices.
 * 4. Triggers next-auth signOut().
 */
export async function secureSignOut(options?: { callbackUrl?: string }) {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";
  const defaultCallback = basePath ? `${basePath}/login` : "/login";
  const callbackUrl = options?.callbackUrl
    ? (basePath && !options.callbackUrl.startsWith(basePath) ? `${basePath}${options.callbackUrl}` : options.callbackUrl)
    : defaultCallback;

  await clearClientRuntimeCaches({
    purgeServiceWorker: true,
    clearOfflineQueues: true,
  });

  await signOut({ callbackUrl });
}
