"use client";

import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { UserRole } from "@schoolmitra/validators/roleConfig";
import { canRoleAccessRoute } from "@schoolmitra/validators/routeAccess";
import { getAuthorizedPrefetchRoutesForRole } from "./navigationPrefetchConfig";

export const MAX_CONCURRENT_PREFETCHES = 2;
const INTENT_DEBOUNCE_MS = 120;
const IN_FLIGHT_SETTLE_MS = 900;
const BACKPRESSURE_COOLDOWN_MS = 30_000;

interface NetworkInfoLike {
  saveData?: boolean;
  effectiveType?: string;
}

class ModulePrepCoordinator {
  private prefetched = new Set<string>();
  private inFlight = new Set<string>();
  private queue: Array<{ href: string; router: Pick<AppRouterInstance, "prefetch"> }> = [];
  private activeKey = "";
  private suspendedUntil = 0;
  private backgroundTimer: ReturnType<typeof setTimeout> | null = null;

  public reset(newScopeKey = ""): void {
    this.prefetched.clear();
    this.inFlight.clear();
    this.queue = [];
    this.activeKey = newScopeKey;
    this.suspendedUntil = 0;
    if (this.backgroundTimer) {
      clearTimeout(this.backgroundTimer);
      this.backgroundTimer = null;
    }
  }

  public syncScope(scopeKey: string): void {
    if (this.activeKey && this.activeKey !== scopeKey) {
      this.reset(scopeKey);
    } else {
      this.activeKey = scopeKey;
    }
  }

  public reportBackendPressure(): void {
    this.suspendedUntil = Date.now() + BACKPRESSURE_COOLDOWN_MS;
    this.queue = [];
  }

  public isSuspended(): boolean {
    if (typeof window === "undefined") return true;
    if (Date.now() < this.suspendedUntil) return true;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return true;

    const nav = navigator as Navigator & {
      connection?: NetworkInfoLike;
      deviceMemory?: number;
    };
    const conn = nav.connection;
    if (conn?.saveData) return true;
    if (conn?.effectiveType && (conn.effectiveType === "slow-2g" || conn.effectiveType === "2g")) {
      return true;
    }
    return false;
  }

  public canRunBackgroundWarmup(): { allowed: boolean; includeSecondary: boolean } {
    if (this.isSuspended()) return { allowed: false, includeSecondary: false };
    const nav = navigator as Navigator & {
      connection?: NetworkInfoLike;
      deviceMemory?: number;
      hardwareConcurrency?: number;
    };
    const conn = nav.connection;
    if (conn?.effectiveType === "3g") {
      // Conserve bandwidth on 3G: allow explicit hover/focus intent, skip background burst
      return { allowed: false, includeSecondary: false };
    }
    const lowMem = typeof nav.deviceMemory === "number" && nav.deviceMemory <= 2;
    const lowCpu = typeof nav.hardwareConcurrency === "number" && nav.hardwareConcurrency <= 2;
    if (lowMem || lowCpu) {
      return { allowed: false, includeSecondary: false };
    }
    return { allowed: true, includeSecondary: true };
  }

  public canPrefetchHref(href: string, role?: UserRole | string | null): boolean {
    if (!href || !href.startsWith("/")) return false;
    if (role && !canRoleAccessRoute(role as UserRole, href)) return false;
    return true;
  }

  public enqueue(
    href: string,
    router: Pick<AppRouterInstance, "prefetch">,
    role?: UserRole | string | null
  ): boolean {
    if (this.isSuspended()) return false;
    if (!this.canPrefetchHref(href, role)) return false;
    const clean = href.split("#")[0] || href;
    if (this.prefetched.has(clean) || this.inFlight.has(clean)) return false;
    if (this.queue.some((q) => q.href === clean)) return false;
    this.queue.push({ href: clean, router });
    this.drain();
    return true;
  }

  public enqueuePriorityNow(
    href: string,
    router: Pick<AppRouterInstance, "prefetch">,
    role?: UserRole | string | null
  ): boolean {
    if (this.isSuspended()) return false;
    if (!this.canPrefetchHref(href, role)) return false;
    const clean = href.split("#")[0] || href;
    if (this.prefetched.has(clean) || this.inFlight.has(clean)) return true;

    if (this.inFlight.size >= MAX_CONCURRENT_PREFETCHES) {
      // Put at front of bounded queue instead of exceeding 2 concurrent prefetches
      if (!this.queue.some((q) => q.href === clean)) {
        this.queue.unshift({ href: clean, router });
      }
      return false;
    }

    this.dispatch(clean, router);
    return true;
  }

  public schedulePostLcpRoleWarmup(
    role: UserRole | string | null | undefined,
    schoolId: string | null | undefined,
    pathname: string | null | undefined,
    router: Pick<AppRouterInstance, "prefetch">
  ): () => void {
    const scopeKey = `${role || "ANON"}:${schoolId || "PUBLIC"}`;
    this.syncScope(scopeKey);

    const check = this.canRunBackgroundWarmup();
    if (!check.allowed) return () => {};

    const routes = getAuthorizedPrefetchRoutesForRole(role, pathname, check.includeSecondary);
    if (routes.length === 0) return () => {};

    let cancelled = false;
    let idleId: number | undefined;
    let timerId: ReturnType<typeof setTimeout> | undefined;

    const startWarmup = () => {
      if (cancelled || this.isSuspended()) return;
      for (const route of routes) {
        this.enqueue(route, router, role);
      }
    };

    const scheduleAfterLcp = () => {
      if (cancelled) return;
      if ("requestIdleCallback" in window) {
        idleId = (
          window as unknown as {
            requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
          }
        ).requestIdleCallback(startWarmup, { timeout: 3000 });
      } else {
        timerId = setTimeout(startWarmup, 1400);
      }
    };

    // Start only after initial paint & hydration + settle delay so LCP is never contested
    const bootTimer = setTimeout(scheduleAfterLcp, 1200);

    return () => {
      cancelled = true;
      clearTimeout(bootTimer);
      if (timerId !== undefined) clearTimeout(timerId);
      if (idleId !== undefined && "cancelIdleCallback" in window) {
        (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(idleId);
      }
    };
  }

  public getStats() {
    return {
      prefetchedCount: this.prefetched.size,
      inFlightCount: this.inFlight.size,
      queuedCount: this.queue.length,
      maxConcurrency: MAX_CONCURRENT_PREFETCHES,
      suspended: this.isSuspended(),
    };
  }

  private dispatch(href: string, router: Pick<AppRouterInstance, "prefetch">): void {
    this.inFlight.add(href);
    this.prefetched.add(href);
    try {
      router.prefetch(href as any);
    } catch {
      // Fail silently on transient prefetch error
    }
    setTimeout(() => {
      this.inFlight.delete(href);
      this.drain();
    }, IN_FLIGHT_SETTLE_MS);
  }

  private drain(): void {
    if (this.isSuspended()) return;
    while (this.inFlight.size < MAX_CONCURRENT_PREFETCHES && this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next) break;
      if (this.prefetched.has(next.href) || this.inFlight.has(next.href)) continue;
      this.dispatch(next.href, next.router);
    }
  }
}

export const modulePrepCoordinator = new ModulePrepCoordinator();

export function createIntentPrefetchHandlers(
  href: string,
  router: Pick<AppRouterInstance, "prefetch">,
  role?: UserRole | string | null
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const trigger = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      modulePrepCoordinator.enqueuePriorityNow(href, router, role);
    }, INTENT_DEBOUNCE_MS);
  };
  const cancel = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return {
    onPointerEnter: trigger,
    onFocus: trigger,
    onTouchStart: () => {
      // Immediate intent hint on touchstart without 120ms hover delay
      modulePrepCoordinator.enqueuePriorityNow(href, router, role);
    },
    onPointerLeave: cancel,
    onBlur: cancel,
  };
}

export function resetModulePrepCache(): void {
  modulePrepCoordinator.reset();
}
