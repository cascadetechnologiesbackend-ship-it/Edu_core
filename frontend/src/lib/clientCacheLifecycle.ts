"use client";

import { useContext, useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { AuthSessionContext } from "@/components/providers/AuthSessionProvider";
import { normalizeQueryScope, type QueryScope } from "./queryKeys";

let registeredQueryClient: QueryClient | null = null;
let effectiveScopeOverride: QueryScope | null = null;
const effectiveScopeListeners = new Set<() => void>();

export function setEffectiveSessionScopeOverride(scope: QueryScope | null): void {
  const nextSerialized = scope
    ? `${JSON.stringify(normalizeQueryScope(scope))}:${Boolean(scope.isImpersonating)}`
    : null;
  const prevSerialized = effectiveScopeOverride
    ? `${JSON.stringify(normalizeQueryScope(effectiveScopeOverride))}:${Boolean(effectiveScopeOverride.isImpersonating)}`
    : null;
  if (nextSerialized === prevSerialized) return;
  effectiveScopeOverride = scope;
  for (const listener of effectiveScopeListeners) {
    listener();
  }
}

export function subscribeEffectiveSessionScopeOverride(listener: () => void): () => void {
  effectiveScopeListeners.add(listener);
  return () => {
    effectiveScopeListeners.delete(listener);
  };
}

export function getEffectiveSessionScopeOverride(): QueryScope | null {
  return effectiveScopeOverride;
}

export function hasVolatileClientStorage(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.sessionStorage.length > 0) return true;
    for (const key of VOLATILE_LOCAL_STORAGE_KEYS) {
      if (window.localStorage.getItem(key) !== null) return true;
    }
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && VOLATILE_LOCAL_STORAGE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
        return true;
      }
    }
  } catch {
    // ignore storage access errors
  }
  return false;
}

const VOLATILE_LOCAL_STORAGE_KEYS = [
  "edu_counter_recent_students",
  "edu.recent.students",
  "academics_tab",
  "transport_tab",
];

const VOLATILE_LOCAL_STORAGE_PREFIXES = [
  "edu_last_voucher_",
  "edu.finance.tab.",
  "edu_core_queued_",
];

export function registerQueryClient(client: QueryClient): void {
  registeredQueryClient = client;
}

export function getRegisteredQueryClient(): QueryClient | null {
  return registeredQueryClient;
}

export interface ClearRuntimeCacheOptions {
  purgeServiceWorker?: boolean;
  clearOfflineQueues?: boolean;
  router?: { refresh?: () => void } | null;
}

/**
 * Clears all client-side in-memory and storage caches across logout,
 * session revocation, impersonation start/exit, or tenant/role switches.
 */
export async function clearClientRuntimeCaches(
  options: ClearRuntimeCacheOptions = {},
): Promise<void> {
  const { purgeServiceWorker = true, clearOfflineQueues = true, router } = options;

  try {
    registeredQueryClient?.clear();
  } catch {
    // ignore QueryClient teardown errors
  }

  try {
    const { resetModulePrepCache } = await import("./modulePrepEngine");
    resetModulePrepCache();
  } catch {
    // ignore coordinator reset errors
  }

  if (typeof window !== "undefined") {
    try {
      for (const key of VOLATILE_LOCAL_STORAGE_KEYS) {
        window.localStorage.removeItem(key);
      }
      const dynamicKeys: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && VOLATILE_LOCAL_STORAGE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
          dynamicKeys.push(k);
        }
      }
      for (const k of dynamicKeys) {
        window.localStorage.removeItem(k);
      }
    } catch {
      // ignore storage access errors
    }

    try {
      window.sessionStorage.clear();
    } catch {
      // ignore sessionStorage access errors
    }

    if (clearOfflineQueues) {
      await import("./offline/studentSubmissionQueue")
        .then((m) => m.clearQueuedStudentSubmissions())
        .catch(() => {});
    }

    if (purgeServiceWorker) {
      if ("serviceWorker" in navigator) {
        try {
          navigator.serviceWorker.controller?.postMessage({ type: "CLEAR_AUTH_CACHE" });
          if (typeof navigator.serviceWorker.getRegistrations === "function") {
            const regs = await navigator.serviceWorker.getRegistrations();
            for (const reg of regs) {
              reg.active?.postMessage({ type: "CLEAR_AUTH_CACHE" });
              reg.waiting?.postMessage({ type: "CLEAR_AUTH_CACHE" });
            }
          }
        } catch {
          // ignore SW messaging errors
        }
      }
      if ("caches" in window) {
        try {
          const cacheNames = await caches.keys();
          await Promise.all(cacheNames.map((name) => caches.delete(name)));
        } catch {
          // ignore CacheStorage delete errors
        }
      }
    }
  }

  try {
    router?.refresh?.();
  } catch {
    // ignore router refresh errors
  }
}

/**
 * Propagates the current authenticated identity scope key ("userId:schoolId:role" or null)
 * to the active Service Worker so exam document caching strictly enforces current-session binding.
 */
export async function syncServiceWorkerSessionScope(scopeKey: string | null): Promise<void> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const msg = { type: "SET_SESSION_SCOPE", scopeKey };
    navigator.serviceWorker.controller?.postMessage(msg);
    if (typeof navigator.serviceWorker.getRegistrations === "function") {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const reg of regs) {
        if (reg.active && reg.active !== navigator.serviceWorker.controller) {
          reg.active.postMessage(msg);
        }
        reg.waiting?.postMessage(msg);
      }
    }
  } catch {
    // ignore SW messaging errors
  }
}

/**
 * Reads active session tenant/actor scope safely without crashing when rendered
 * outside <SessionProvider> (e.g., isolated component unit tests).
 */
export function useOptionalQueryScope(override?: QueryScope) {
  const sessionCtx = useContext(AuthSessionContext);
  const scopeOverride = useSyncExternalStore(
    subscribeEffectiveSessionScopeOverride,
    getEffectiveSessionScopeOverride,
    () => null,
  );
  const sessionUser = sessionCtx?.data?.user as
    | { id?: string; schoolId?: string | null; role?: string | null }
    | undefined;

  return normalizeQueryScope({
    schoolId: override?.schoolId ?? scopeOverride?.schoolId ?? sessionUser?.schoolId ?? null,
    userId: override?.userId ?? scopeOverride?.userId ?? sessionUser?.id ?? null,
    role: override?.role ?? scopeOverride?.role ?? sessionUser?.role ?? null,
    isImpersonating:
      override?.isImpersonating ?? scopeOverride?.isImpersonating ?? false,
  });
}
