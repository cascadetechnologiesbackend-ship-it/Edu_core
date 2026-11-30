import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAuthorizedPrefetchRoutesForRole } from "@/lib/navigationPrefetchConfig";
import {
  createIntentPrefetchHandlers,
  MAX_CONCURRENT_PREFETCHES,
  modulePrepCoordinator,
  resetModulePrepCache,
} from "@/lib/modulePrepEngine";

const originalWindow = globalThis.window;
const originalNavigator = globalThis.navigator;
const originalDocument = globalThis.document;

function stubBrowserEnv(overrides?: {
  saveData?: boolean;
  effectiveType?: string;
  deviceMemory?: number;
  hardwareConcurrency?: number;
  visibilityState?: DocumentVisibilityState;
  withRequestIdleCallback?: boolean;
}) {
  const nav = {
    connection: {
      saveData: overrides?.saveData ?? false,
      effectiveType: overrides?.effectiveType ?? "4g",
    },
    deviceMemory: overrides?.deviceMemory ?? 8,
    hardwareConcurrency: overrides?.hardwareConcurrency ?? 8,
  };

  const doc = {
    visibilityState: overrides?.visibilityState ?? "visible",
  };

  const win: Record<string, unknown> = {};
  if (overrides?.withRequestIdleCallback) {
    win.requestIdleCallback = (cb: () => void) => setTimeout(cb, 0) as unknown as number;
    win.cancelIdleCallback = (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
  }

  Object.defineProperty(globalThis, "window", { value: win, configurable: true, writable: true });
  Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true, writable: true });
  Object.defineProperty(globalThis, "document", { value: doc, configurable: true, writable: true });
}

function restoreBrowserEnv() {
  Object.defineProperty(globalThis, "window", {
    value: originalWindow,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "navigator", {
    value: originalNavigator,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, "document", {
    value: originalDocument,
    configurable: true,
    writable: true,
  });
}

describe("navigationPrefetchConfig & ModulePrepEngine (Phase P2)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    stubBrowserEnv();
    resetModulePrepCache();
  });

  afterEach(() => {
    resetModulePrepCache();
    vi.useRealTimers();
    restoreBrowserEnv();
  });

  it("filters role prefetch manifests strictly through route RBAC", () => {
    const teacherRoutes = getAuthorizedPrefetchRoutesForRole("TEACHER", "/teacher/dashboard", true);
    expect(teacherRoutes.length).toBeGreaterThan(0);
    expect(teacherRoutes).not.toContain("/teacher/dashboard");
    expect(teacherRoutes).not.toContain("/hr");
    expect(teacherRoutes).not.toContain("/school/fee-audit");
    expect(teacherRoutes).not.toContain("/super-admin/dashboard");

    const studentRoutes = getAuthorizedPrefetchRoutesForRole("STUDENT", "/student/dashboard", true);
    expect(studentRoutes).toContain("/student/homework");
    expect(studentRoutes).not.toContain("/parent/fees");
    expect(studentRoutes).not.toContain("/dashboard");

    const adminRoutes = getAuthorizedPrefetchRoutesForRole("SCHOOL_ADMIN", "/dashboard", true);
    expect(adminRoutes).toContain("/students");
    expect(adminRoutes).not.toContain("/super-admin/dashboard");

    expect(getAuthorizedPrefetchRoutesForRole("UNKNOWN_ROLE", "/")).toEqual([]);
    expect(getAuthorizedPrefetchRoutesForRole(null, "/")).toEqual([]);
  });

  it("enforces MAX_CONCURRENT_PREFETCHES = 2 and drains queued routes sequentially", () => {
    expect(MAX_CONCURRENT_PREFETCHES).toBe(2);
    const prefetch = vi.fn();
    const router = { prefetch };

    expect(modulePrepCoordinator.enqueue("/teacher/classes", router, "TEACHER")).toBe(true);
    expect(modulePrepCoordinator.enqueue("/teacher/attendance", router, "TEACHER")).toBe(true);
    expect(modulePrepCoordinator.enqueue("/teacher/grading", router, "TEACHER")).toBe(true);
    expect(modulePrepCoordinator.enqueue("/teacher/homework", router, "TEACHER")).toBe(true);

    // At most 2 prefetches may run simultaneously; remaining 2 wait in queue
    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(modulePrepCoordinator.getStats().inFlightCount).toBe(2);
    expect(modulePrepCoordinator.getStats().queuedCount).toBe(2);

    // Priority intent prefetch while 2 are in flight must not exceed MAX_CONCURRENT_PREFETCHES
    const startedNow = modulePrepCoordinator.enqueuePriorityNow("/teacher/timetable", router, "TEACHER");
    expect(startedNow).toBe(false);
    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(modulePrepCoordinator.getStats().queuedCount).toBe(3);

    // Advance past IN_FLIGHT_SETTLE_MS (900ms) so queued batch drains
    vi.advanceTimersByTime(950);
    expect(prefetch).toHaveBeenCalledTimes(4);
    expect(modulePrepCoordinator.getStats().inFlightCount).toBe(2);

    vi.advanceTimersByTime(950);
    expect(prefetch).toHaveBeenCalledTimes(5);
    expect(modulePrepCoordinator.getStats().inFlightCount).toBe(1);
    expect(modulePrepCoordinator.getStats().queuedCount).toBe(0);

    vi.advanceTimersByTime(950);
    expect(modulePrepCoordinator.getStats().inFlightCount).toBe(0);
    expect(modulePrepCoordinator.getStats().queuedCount).toBe(0);
  });

  it("blocks unauthorized cross-role routes from ever being enqueued", () => {
    const prefetch = vi.fn();
    const router = { prefetch };

    expect(modulePrepCoordinator.enqueue("/hr", router, "TEACHER")).toBe(false);
    expect(modulePrepCoordinator.enqueue("/school/fee-audit", router, "STUDENT")).toBe(false);
    expect(modulePrepCoordinator.enqueuePriorityNow("/super-admin/schools", router, "SCHOOL_ADMIN")).toBe(false);
    expect(modulePrepCoordinator.enqueue("/students", router, "DRIVER")).toBe(false);
    expect(prefetch).not.toHaveBeenCalled();
  });

  it("suspends background warmup and intent prefetching under constrained conditions & backpressure", () => {
    const prefetch = vi.fn();
    const router = { prefetch };

    stubBrowserEnv({ saveData: true });
    expect(modulePrepCoordinator.isSuspended()).toBe(true);
    expect(modulePrepCoordinator.enqueue("/students", router, "SCHOOL_ADMIN")).toBe(false);
    expect(prefetch).not.toHaveBeenCalled();

    stubBrowserEnv({ effectiveType: "2g" });
    expect(modulePrepCoordinator.isSuspended()).toBe(true);
    expect(modulePrepCoordinator.enqueuePriorityNow("/students", router, "SCHOOL_ADMIN")).toBe(false);

    stubBrowserEnv({ visibilityState: "hidden" });
    expect(modulePrepCoordinator.isSuspended()).toBe(true);

    // 3G pauses automatic background burst, while allowing explicit hover intent
    stubBrowserEnv({ effectiveType: "3g" });
    expect(modulePrepCoordinator.canRunBackgroundWarmup()).toEqual({
      allowed: false,
      includeSecondary: false,
    });
    expect(modulePrepCoordinator.enqueuePriorityNow("/students", router, "SCHOOL_ADMIN")).toBe(true);
    expect(prefetch).toHaveBeenCalledTimes(1);

    // Low RAM / CPU pauses automatic background warmup
    stubBrowserEnv({ deviceMemory: 2 });
    expect(modulePrepCoordinator.canRunBackgroundWarmup().allowed).toBe(false);
    stubBrowserEnv({ hardwareConcurrency: 2 });
    expect(modulePrepCoordinator.canRunBackgroundWarmup().allowed).toBe(false);

    // Backend pressure clears queue and enforces cooldown
    stubBrowserEnv();
    modulePrepCoordinator.reportBackendPressure();
    expect(modulePrepCoordinator.isSuspended()).toBe(true);
    expect(modulePrepCoordinator.enqueue("/attendance", router, "SCHOOL_ADMIN")).toBe(false);
    vi.advanceTimersByTime(31_000);
    expect(modulePrepCoordinator.isSuspended()).toBe(false);
  });

  it("delays post-LCP warmup until initial paint & hydration settle", () => {
    const prefetch = vi.fn();
    const router = { prefetch };

    const cleanup = modulePrepCoordinator.schedulePostLcpRoleWarmup(
      "SCHOOL_ADMIN",
      "school-1",
      "/dashboard",
      router,
    );

    // Must not fire before LCP + settle delay (1200ms boot + 1400ms fallback)
    expect(prefetch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1100);
    expect(prefetch).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1600);
    expect(prefetch).toHaveBeenCalledTimes(2);
    cleanup();
  });

  it("debounces hover intent and cancels on leave before triggering prefetch", () => {
    const prefetch = vi.fn();
    const router = { prefetch };
    const handlers = createIntentPrefetchHandlers("/students", router, "SCHOOL_ADMIN");

    handlers.onPointerEnter();
    vi.advanceTimersByTime(60);
    handlers.onPointerLeave();
    vi.advanceTimersByTime(200);
    expect(prefetch).not.toHaveBeenCalled();

    handlers.onPointerEnter();
    vi.advanceTimersByTime(150);
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith("/students");
  });

  it("resets scope across tenant/role switch and prevents stale dedupe state", () => {
    const prefetch = vi.fn();
    const router = { prefetch };

    modulePrepCoordinator.syncScope("SCHOOL_ADMIN:school-1");
    expect(modulePrepCoordinator.enqueue("/students", router, "SCHOOL_ADMIN")).toBe(true);
    expect(modulePrepCoordinator.enqueue("/students", router, "SCHOOL_ADMIN")).toBe(false);

    modulePrepCoordinator.syncScope("SCHOOL_ADMIN:school-2");
    expect(modulePrepCoordinator.getStats().prefetchedCount).toBe(0);
    expect(modulePrepCoordinator.enqueue("/students", router, "SCHOOL_ADMIN")).toBe(true);
    expect(prefetch).toHaveBeenCalledTimes(2);
  });

  it("keeps blanket Link viewport prefetch disabled on core navigation shells", () => {
    const filesToCheck = [
      "../components/layout/Sidebar.tsx",
      "../components/layout/BottomNav.tsx",
      "../components/layout/MobileBottomNav.tsx",
      "../components/finance/FinanceTabs.tsx",
    ];
    for (const rel of filesToCheck) {
      const fullPath = path.resolve(__dirname, "..", rel);
      const src = readFileSync(fullPath, "utf8");
      expect(src).toContain("prefetch={false}");
      expect(src).toContain("createIntentPrefetchHandlers");
    }
  });
});
