import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockRedis } = vi.hoisted(() => {
  const store = new Map<string, string>();
  const setStore = new Map<string, Set<string>>();
  const published: Array<{ channel: string; message: string }> = [];

  function createMiniEmitter() {
    const handlers = new Map<string, Array<(...args: any[]) => void>>();
    return {
      on(event: string, fn: (...args: any[]) => void) {
        if (!handlers.has(event)) handlers.set(event, []);
        handlers.get(event)!.push(fn);
        return this;
      },
      emit(event: string, ...args: any[]) {
        for (const fn of handlers.get(event) ?? []) fn(...args);
        return true;
      },
    };
  }

  const subscribers: Array<ReturnType<typeof createMiniEmitter>> = [];
  const sub = Object.assign(createMiniEmitter(), {
    subscribe: vi.fn((_ch: string, cb?: (err?: Error | null) => void) => cb?.(null)),
    disconnect: vi.fn(),
  });
  subscribers.push(sub);

  let spawnIndependentSubscribers = false;
  let redisAvailable = true;
  const mockRecordRedisFailure = vi.fn();

  return {
    mockRedis: {
      status: "ready",
      store,
      setStore,
      published,
      sub,
      isAvailable: () => redisAvailable,
      setAvailable(flag: boolean) {
        redisAvailable = flag;
      },
      recordFailure: mockRecordRedisFailure,
      enableIndependentSubscribers(enabled: boolean) {
        spawnIndependentSubscribers = enabled;
      },
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      set: vi.fn(async (key: string, val: string) => {
        store.set(key, val);
        return "OK";
      }),
      setex: vi.fn(async (key: string, _ttl: number, val: string) => {
        store.set(key, val);
        return "OK";
      }),
      del: vi.fn(async (...keys: string[]) => {
        let count = 0;
        for (const k of keys) {
          if (store.delete(k)) count++;
          if (setStore.delete(k)) count++;
        }
        return count;
      }),
      sadd: vi.fn(async (key: string, member: string) => {
        if (!setStore.has(key)) setStore.set(key, new Set());
        setStore.get(key)!.add(member);
        return 1;
      }),
      expire: vi.fn(async () => 1),
      smembers: vi.fn(async (key: string) => Array.from(setStore.get(key) ?? [])),
      publish: vi.fn(async (channel: string, message: string) => {
        published.push({ channel, message });
        for (const listenerSub of subscribers) {
          listenerSub.emit("message", channel, message);
        }
        return subscribers.length;
      }),
      keys: vi.fn(async () => {
        throw new Error("Blocking redis.keys() must never be called");
      }),
      scanStream: vi.fn(({ match }: { match: string }) => {
        const prefix = match.replace(/\*$/, "");
        const emitter = createMiniEmitter();
        queueMicrotask(() => {
          const matched = Array.from(store.keys()).filter((k) => k.startsWith(prefix));
          if (matched.length > 0) emitter.emit("data", matched);
          emitter.emit("end");
        });
        return emitter;
      }),
      duplicate: vi.fn(() => {
        if (!spawnIndependentSubscribers) {
          return sub;
        }
        const workerSub = Object.assign(createMiniEmitter(), {
          subscribe: vi.fn((_ch: string, cb?: (err?: Error | null) => void) => cb?.(null)),
          disconnect: vi.fn(),
        });
        subscribers.push(workerSub);
        return workerSub;
      }),
    },
  };
});

vi.mock("../rateLimiter", () => ({
  redis: mockRedis,
  valkey: mockRedis,
  isRedisAvailable: () => mockRedis.isAvailable(),
  isValkeyAvailable: () => mockRedis.isAvailable(),
  recordRedisFailure: mockRedis.recordFailure,
  recordValkeyFailure: mockRedis.recordFailure,
}));

import {
  _resetMemoryCache,
  getCachedDashboardSummary,
  getOrComputeDashboardSummary,
  invalidateDashboardCache,
  setCachedDashboardSummary,
} from "../dashboardCache";
import {
  _getFinanceMemoryStats,
  _resetFinanceMemoryCache,
  getCachedFinanceData,
  getOrComputeFinanceData,
  invalidateFinanceTags,
  setCachedFinanceData,
} from "../financeCache";
import { buildTenantCacheKey, getCached, invalidateCache, setCached } from "../cache";
import { invalidateSchoolCache } from "../schoolCache";
import {
  CACHE_INVALIDATE_CHANNEL,
  _dispatchCacheInvalidationForTests,
  _resetCacheInvalidationBusForTests,
} from "../cacheInvalidationBus";

describe("Phase P4: Unified Pub/Sub L1 Invalidation, Single-Flight Coalescing & Security", () => {
  beforeEach(() => {
    _resetMemoryCache();
    _resetFinanceMemoryCache();
    _resetCacheInvalidationBusForTests();
    mockRedis.store.clear();
    mockRedis.setStore.clear();
    mockRedis.published.length = 0;
    mockRedis.setAvailable(true);
    vi.clearAllMocks();
  });

  afterEach(() => {
    mockRedis.setAvailable(true);
    _resetMemoryCache();
    _resetFinanceMemoryCache();
    _resetCacheInvalidationBusForTests();
  });

  it("evicts L1 dashboard memory across simulated worker processes via Redis Pub/Sub", async () => {
    await setCachedDashboardSummary("school-a", { totalStudents: 420 });
    await setCachedDashboardSummary("school-b", { totalStudents: 810 });

    // Remove Redis backing temporarily to simulate L1 hit only on Worker B
    mockRedis.store.clear();
    expect(await getCachedDashboardSummary("school-a")).toEqual({ totalStudents: 420 });

    // Simulate remote Worker A publishing dashboard invalidation for school-a
    _dispatchCacheInvalidationForTests({ kind: "dashboard", schoolId: "school-a" });

    expect(await getCachedDashboardSummary("school-a")).toBeNull();
    expect(await getCachedDashboardSummary("school-b")).toEqual({ totalStudents: 810 });

    await invalidateDashboardCache("school-b");
    expect(mockRedis.publish).toHaveBeenCalledWith(
      CACHE_INVALIDATE_CHANNEL,
      JSON.stringify({ kind: "dashboard", schoolId: "school-b" }),
    );
  });

  it("evicts L1 finance entries across processes by tag without leaking memoryTagIndex on overflow", async () => {
    // 1. Overflow beyond MAX_MEMORY_ENTRIES (1000) and verify memoryTagIndex trims evicted keys
    for (let i = 0; i < 1050; i++) {
      await setCachedFinanceData("school-overflow", "item", { idx: i }, {
        params: String(i),
        tags: [`tag:item:${i}`],
        ttlSeconds: 300,
      });
    }
    const statsAfterOverflow = _getFinanceMemoryStats();
    expect(statsAfterOverflow.entries).toBeLessThanOrEqual(1000);
    // Evicted keys' unique tags must have been pruned from memoryTagIndex
    expect(statsAfterOverflow.tagIndexSize).toBeLessThanOrEqual(1000);

    _resetFinanceMemoryCache();
    mockRedis.store.clear();

    // 2. Cross-process tag invalidation via Pub/Sub
    await setCachedFinanceData("school-a", "fee_structures", [{ id: "fs-1" }], {
      params: "ay-1",
      tags: ["fee_structures:school-a", "school:school-a"],
    });
    mockRedis.store.clear();

    _dispatchCacheInvalidationForTests({
      kind: "finance",
      schoolId: "school-a",
      tags: ["fee_structures:school-a"],
    });

    expect(await getCachedFinanceData("school-a", "fee_structures", "ay-1")).toBeNull();

    await invalidateFinanceTags("school-a", ["school:school-a"]);
    expect(mockRedis.publish).toHaveBeenCalledWith(
      CACHE_INVALIDATE_CHANNEL,
      JSON.stringify({ kind: "finance", schoolId: "school-a", tags: ["school:school-a"] }),
    );
  });

  it("coalesces concurrent cache misses via single-flight per tenant without cross-tenant bleed", async () => {
    let dashboardCallsA = 0;
    let dashboardCallsB = 0;

    const results = await Promise.all([
      ...Array.from({ length: 8 }, () =>
        getOrComputeDashboardSummary("school-a", async () => {
          dashboardCallsA++;
          await new Promise((r) => setTimeout(r, 15));
          return { tenant: "A", count: 100 };
        }),
      ),
      ...Array.from({ length: 4 }, () =>
        getOrComputeDashboardSummary("school-b", async () => {
          dashboardCallsB++;
          await new Promise((r) => setTimeout(r, 15));
          return { tenant: "B", count: 200 };
        }),
      ),
    ]);

    expect(dashboardCallsA).toBe(1);
    expect(dashboardCallsB).toBe(1);
    expect(results.slice(0, 8).every((r) => r.tenant === "A" && r.count === 100)).toBe(true);
    expect(results.slice(8).every((r) => r.tenant === "B" && r.count === 200)).toBe(true);

    let financeCalls = 0;
    const finRes = await Promise.all(
      Array.from({ length: 6 }, () =>
        getOrComputeFinanceData("school-a", "hub_kpis", async () => {
          financeCalls++;
          await new Promise((r) => setTimeout(r, 10));
          return { collected: 55000 };
        }),
      ),
    );
    expect(financeCalls).toBe(1);
    expect(finRes.every((r) => r.collected === 55000)).toBe(true);
  });

  it("uses non-blocking scanStream instead of redis.keys during wildcard school invalidation", async () => {
    mockRedis.store.set("cache:school:school-1", JSON.stringify({ id: "school-1" }));
    mockRedis.store.set("cache:school:school-2", JSON.stringify({ id: "school-2" }));

    await invalidateSchoolCache();

    expect(mockRedis.keys).not.toHaveBeenCalled();
    expect(mockRedis.scanStream).toHaveBeenCalledWith({
      match: "cache:school:*",
      count: 200,
    });
    expect(mockRedis.store.has("cache:school:school-1")).toBe(false);
    expect(mockRedis.store.has("cache:school:school-2")).toBe(false);
  });

  it("enforces tenant-scoped cache keys on legacy cache.ts wrapper", async () => {
    await expect(getCached("feeStructures:unscoped")).rejects.toThrow(
      /Unscoped cache key rejected/,
    );
    await expect(setCached("global:anything", { x: 1 })).rejects.toThrow(
      /Unscoped cache key rejected/,
    );
    await expect(invalidateCache("bad-key")).rejects.toThrow(
      /Unscoped cache key rejected/,
    );

    const safeKey = buildTenantCacheKey("school-a", "settings", "v1");
    await setCached(safeKey, { enabled: true }, 120);
    expect(await getCached<{ enabled: boolean }>(safeKey)).toEqual({ enabled: true });
    await invalidateCache(safeKey);
    expect(await getCached(safeKey)).toBeNull();
  });

  it("flushes all L1 caches across dashboard, finance, and tenant keys when Redis disconnects and reconnects (R3)", async () => {
    await setCachedDashboardSummary("school-a", { totalStudents: 111 });
    await setCachedFinanceData("school-a", "hub_kpis", { collected: 99000 }, {
      tags: ["shared-tag", "school:school-a"],
    });
    const tenantKey = buildTenantCacheKey("school-a", "settings", "reconnect-test");
    await setCached(tenantKey, { ready: true }, 120);

    // Clear Redis backing so values only exist in process-local L1
    mockRedis.store.clear();
    expect(await getCachedDashboardSummary("school-a")).toEqual({ totalStudents: 111 });
    expect(await getCachedFinanceData("school-a", "hub_kpis")).toEqual({ collected: 99000 });
    expect(await getCached(tenantKey)).toEqual({ ready: true });

    // Simulate Redis Pub/Sub connection drop followed by automatic reconnect & re-subscribe
    mockRedis.sub.emit("error", new Error("ECONNRESET"));
    mockRedis.sub.emit("ready");

    expect(await getCachedDashboardSummary("school-a")).toBeNull();
    expect(await getCachedFinanceData("school-a", "hub_kpis")).toBeNull();
    expect(await getCached(tenantKey)).toBeNull();
  });

  it("prevents cross-tenant finance tag eviction even if two tenants share an identical bare tag name (R3)", async () => {
    await setCachedFinanceData("school-a", "hub_kpis", { val: "A" }, {
      tags: ["bare-shared-tag"],
    });
    await setCachedFinanceData("school-b", "hub_kpis", { val: "B" }, {
      tags: ["bare-shared-tag"],
    });
    mockRedis.store.clear();

    await invalidateFinanceTags("school-a", ["bare-shared-tag"]);

    expect(await getCachedFinanceData("school-a", "hub_kpis")).toBeNull();
    expect(await getCachedFinanceData("school-b", "hub_kpis")).toEqual({ val: "B" });
  });

  it("evicts Worker B L1 caches via Redis Pub/Sub broadcast when Worker A invalidates a tenant (multi-worker simulation)", async () => {
    mockRedis.enableIndependentSubscribers(true);

    try {
      // Load independent Worker A and Worker B module graphs sharing only mockRedis Pub/Sub
      vi.resetModules();
      const workerADash = await import("../dashboardCache");
      const workerAFin = await import("../financeCache");

      vi.resetModules();
      const workerBDash = await import("../dashboardCache");
      const workerBFin = await import("../financeCache");

      await workerBDash.setCachedDashboardSummary("school-a", { totalStudents: 222 });
      await workerBDash.setCachedDashboardSummary("school-b", { totalStudents: 333 });
      await workerBFin.setCachedFinanceData("school-a", "hub_kpis", { collected: 77000 }, {
        tags: ["fee:school-a"],
      });

      // Purge Redis backing so Worker B reads strictly from its isolated module-local L1 memory
      mockRedis.store.clear();
      expect(await workerBDash.getCachedDashboardSummary("school-a")).toEqual({ totalStudents: 222 });
      expect(await workerBFin.getCachedFinanceData("school-a", "hub_kpis")).toEqual({ collected: 77000 });

      // Worker A triggers invalidation -> broadcasts over Redis Pub/Sub -> evicts Worker B's L1 for school-a only
      await workerADash.invalidateDashboardCache("school-a");
      await workerAFin.invalidateFinanceTags("school-a", ["fee:school-a"]);

      expect(await workerBDash.getCachedDashboardSummary("school-a")).toBeNull();
      expect(await workerBFin.getCachedFinanceData("school-a", "hub_kpis")).toBeNull();
      expect(await workerBDash.getCachedDashboardSummary("school-b")).toEqual({ totalStudents: 333 });
    } finally {
      mockRedis.enableIndependentSubscribers(false);
    }
  });

  it("falls back gracefully to in-process L1 / compute when Redis is unavailable or rejects commands (R3)", async () => {
    // 1. Redis marked unavailable (circuit open / missing REDIS_URL)
    mockRedis.setAvailable(false);
    let computeCalls = 0;
    const dashRes = await getOrComputeDashboardSummary("school-offline", async () => {
      computeCalls++;
      return { totalStudents: 55 };
    });
    expect(dashRes).toEqual({ totalStudents: 55 });
    expect(computeCalls).toBe(1);
    expect(mockRedis.get).not.toHaveBeenCalled();
    expect(mockRedis.setex).not.toHaveBeenCalled();

    // Subsequent hit stays fast in process-local L1 and invalidates cleanly without touching Redis
    expect(await getCachedDashboardSummary("school-offline")).toEqual({ totalStudents: 55 });
    await invalidateDashboardCache("school-offline");
    expect(await getCachedDashboardSummary("school-offline")).toBeNull();

    // 2. Redis marked available but network calls reject with ECONNREFUSED
    mockRedis.setAvailable(true);
    mockRedis.get.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    mockRedis.setex.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    mockRedis.del.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    mockRedis.publish.mockRejectedValueOnce(new Error("ECONNREFUSED"));

    const finRes = await getOrComputeFinanceData("school-offline", "hub_kpis", async () => ({
      collected: 12000,
    }));
    expect(finRes).toEqual({ collected: 12000 });
    expect(mockRedis.recordFailure).toHaveBeenCalled();

    await expect(
      invalidateFinanceTags("school-offline", ["school:school-offline"]),
    ).resolves.not.toThrow();
    expect(await getCachedFinanceData("school-offline", "hub_kpis")).toBeNull();
  });
});
