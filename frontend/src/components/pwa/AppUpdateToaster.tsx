"use client";

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAuthSession } from "@/components/providers/AuthSessionProvider";
import { usePathname } from "next/navigation";
import { Sparkles, X, RefreshCw } from "lucide-react";
import {
  clearClientRuntimeCaches,
  getEffectiveSessionScopeOverride,
  subscribeEffectiveSessionScopeOverride,
} from "@/lib/clientCacheLifecycle";

export interface VersionPayload {
  version: string;
  buildId: string;
  targetRoles: string[];
}

/**
 * Resolves the active PWA/app surface from the current pathname,
 * falling back to the user's authenticated role.
 */
export function resolveActiveAppSurface(
  pathname: string | null | undefined,
  sessionRole: string | null | undefined
): string | null {
  const path = pathname || "";
  if (path.startsWith("/teacher")) return "TEACHER";
  if (path.startsWith("/parent")) return "PARENT";
  if (path.startsWith("/student")) return "STUDENT";
  if (path.startsWith("/driver")) return "DRIVER";
  if (path.startsWith("/super-admin")) return "SUPER_ADMIN";
  return sessionRole ? sessionRole.toUpperCase() : null;
}

/**
 * Determines whether an update with `targetRoles` should be shown
 * to the current user's active role and app surface.
 */
export function isUpdateRelevantForApp(
  activeRole: string | null | undefined,
  activeAppSurface: string | null | undefined,
  targetRoles: string[] | null | undefined
): boolean {
  if (!activeRole && !activeAppSurface) return false;
  if (!targetRoles || targetRoles.length === 0) return true;

  const normalizedTargets = targetRoles.map((r) => r.trim().toUpperCase()).filter(Boolean);
  if (normalizedTargets.includes("ALL")) return true;

  const roleUpper = activeRole?.toUpperCase();
  const surfaceUpper = activeAppSurface?.toUpperCase();

  return (
    (Boolean(roleUpper) && normalizedTargets.includes(roleUpper!)) ||
    (Boolean(surfaceUpper) && normalizedTargets.includes(surfaceUpper!))
  );
}

export function AppUpdateToaster() {
  const { data: session } = useAuthSession();
  const pathname = usePathname();
  const scopeOverride = useSyncExternalStore(
    subscribeEffectiveSessionScopeOverride,
    getEffectiveSessionScopeOverride,
    () => null
  );

  const activeRole =
    scopeOverride?.role || (session?.user as { role?: string } | undefined)?.role || null;
  const activeAppSurface = resolveActiveAppSurface(pathname, activeRole);

  const [updateInfo, setUpdateInfo] = useState<{
    version?: string | undefined;
    waitingWorker: ServiceWorker | null;
  } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const initialBuildIdRef = useRef<string | null>(
    process.env.NEXT_PUBLIC_BUILD_ID && process.env.NEXT_PUBLIC_BUILD_ID !== "dev"
      ? process.env.NEXT_PUBLIC_BUILD_ID
      : null
  );
  const targetRolesRef = useRef<string[]>(["ALL"]);

  const triggerPromptIfRelevant = useCallback(
    (waitingWorker: ServiceWorker | null, version?: string) => {
      if (!isUpdateRelevantForApp(activeRole, activeAppSurface, targetRolesRef.current)) {
        return;
      }
      setUpdateInfo((prev) => ({
        version: version || prev?.version,
        waitingWorker: waitingWorker ?? prev?.waitingWorker ?? null,
      }));
    },
    [activeRole, activeAppSurface]
  );

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;

    let cancelled = false;
    const basePath = process.env.NEXT_PUBLIC_BASE_PATH || "";

    const checkVersion = async () => {
      try {
        const res = await fetch(`${basePath}/api/version`, { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as Partial<VersionPayload>;
        if (cancelled) return;

        if (Array.isArray(data.targetRoles) && data.targetRoles.length > 0) {
          targetRolesRef.current = data.targetRoles;
        }

        const serverBuildId = data.buildId ? String(data.buildId) : null;
        if (!serverBuildId || serverBuildId === "dev") return;

        if (!initialBuildIdRef.current) {
          initialBuildIdRef.current = serverBuildId;
          return;
        }

        if (initialBuildIdRef.current !== serverBuildId) {
          triggerPromptIfRelevant(null, data.version);
        }
      } catch {
        // Ignore transient network errors
      }
    };

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (!reg || cancelled) return;
          if (reg.waiting) {
            triggerPromptIfRelevant(reg.waiting);
          }
          reg.addEventListener("updatefound", () => {
            const installing = reg.installing;
            if (!installing) return;
            installing.addEventListener("statechange", () => {
              if (installing.state === "installed" && navigator.serviceWorker.controller) {
                triggerPromptIfRelevant(reg.waiting || installing);
              }
            });
          });
        })
        .catch(() => {});
    }

    void checkVersion();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void checkVersion();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    const interval = window.setInterval(checkVersion, 5 * 60 * 1000);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibility);
      window.clearInterval(interval);
    };
  }, [triggerPromptIfRelevant]);

  if (!updateInfo || dismissed) return null;

  const handleUpdateNow = async () => {
    setIsUpdating(true);
    try {
      if (updateInfo.waitingWorker) {
        updateInfo.waitingWorker.postMessage({ type: "SKIP_WAITING" });
      }
      await clearClientRuntimeCaches({
        purgeServiceWorker: false,
        clearOfflineQueues: false,
        router: null,
      });
    } catch {
      // Ignore cache clear failures before reload
    }
    window.location.reload();
  };

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="app-update-toaster"
      className="fixed bottom-20 sm:bottom-6 right-4 sm:right-6 z-[99999] w-[calc(100%-2rem)] max-w-sm rounded-2xl p-4 bg-card/85 dark:bg-slate-900/85 backdrop-blur-xl border border-border dark:border-white/15 shadow-level-3 animate-fade-scale-in"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-semantic-interactive/15 border border-semantic-interactive/25 text-semantic-interactive flex items-center justify-center shrink-0">
          <Sparkles className="w-5 h-5" />
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-sm font-semibold tracking-tight text-foreground">
              Update Ready
            </h4>
            <button
              type="button"
              onClick={() => setDismissed(true)}
              aria-label="Dismiss update notification"
              className="p-1 -mr-1 -mt-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
            {updateInfo.version
              ? `Version ${updateInfo.version} is ready for your workspace.`
              : "A new version is ready for your workspace."}
          </p>

          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              onClick={handleUpdateNow}
              disabled={isUpdating}
              className="ios-cta-primary flex-1 !min-h-[38px] !py-1.5 text-xs"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isUpdating ? "animate-spin" : ""}`} />
              <span>{isUpdating ? "Updating..." : "Update Now"}</span>
            </button>
            <button
              type="button"
              onClick={() => setDismissed(true)}
              className="ios-cta-secondary !min-h-[38px] !py-1.5 !px-3 text-xs"
            >
              Later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default AppUpdateToaster;
