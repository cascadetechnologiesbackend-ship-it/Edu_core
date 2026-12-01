import {
  valkey,
  isValkeyAvailable,
  recordValkeyFailure,
  redis,
  isRedisAvailable,
  recordRedisFailure,
} from "./rateLimiter";
import {
  ensureCacheInvalidationSubscriber,
  publishCacheInvalidation,
  registerCacheInvalidationListener,
} from "./cacheInvalidationBus";

// ─── S2 Finance Cache Engine Configuration ─────────────────────────────────────
// Governing Spec: SCHOOL-ERP-PERFORMANCE-SPEC.md v2.0 (PF-R41, PF-R45, PF-R47, PF-R80)
// Primary In-Memory Engine: Valkey 7.2+ (Amazon ElastiCache Serverless for Valkey)
// Fallback In-Memory Engine: Redis OSS 7.x
// Freshness Class S2: Working 5-minute TTL jittered between 270s and 330s to prevent thundering herds.
const S2_BASE_TTL_SECONDS = 300;
const S2_JITTER_SECONDS = 60; // +/- 30s jitter
const MAX_MEMORY_L1_TTL_SECONDS = 60;

export interface MemoryCacheEntry<T> {
  data: T;
  expiresAt: number;
  tags: string[];
}

// In-memory L1 cache for sub-millisecond process-level reads
const MAX_MEMORY_ENTRIES = 1000;
const financeMemoryL1 = new Map<string, MemoryCacheEntry<any>>();

// Tag tracking for in-memory L1 invalidation: tag -> Set of cache keys
const memoryTagIndex = new Map<string, Set<string>>();
const inFlightFinance = new Map<string, Promise<any>>();

function evictFinanceMemoryKey(key: string): void {
  const existing = financeMemoryL1.get(key);
  if (existing) {
    for (const tag of existing.tags) {
      const taggedKeys = memoryTagIndex.get(tag);
      if (taggedKeys) {
        taggedKeys.delete(key);
        if (taggedKeys.size === 0) {
          memoryTagIndex.delete(tag);
        }
      }
    }
  }
  financeMemoryL1.delete(key);
}

registerCacheInvalidationListener("finance", (event) => {
  if (event.kind !== "finance" || !event.schoolId || !event.tags?.length) return;
  const tenantPrefix = `t:${event.schoolId}:`;
  for (const tag of event.tags) {
    const keys = memoryTagIndex.get(tag);
    if (!keys) continue;
    for (const k of Array.from(keys)) {
      if (!k.startsWith(tenantPrefix)) continue;
      evictFinanceMemoryKey(k);
    }
  }
});

registerCacheInvalidationListener("all_flush", () => {
  financeMemoryL1.clear();
  memoryTagIndex.clear();
});

/**
 * Trims in-memory cache to bound heap consumption while keeping memoryTagIndex leak-free.
 */
function trimMemoryCacheIfNeeded(): void {
  if (financeMemoryL1.size < MAX_MEMORY_ENTRIES) return;
  const now = Date.now();
  for (const [key, entry] of financeMemoryL1.entries()) {
    if (entry.expiresAt <= now) {
      evictFinanceMemoryKey(key);
    }
  }
  while (financeMemoryL1.size >= MAX_MEMORY_ENTRIES) {
    const oldestKey = financeMemoryL1.keys().next().value;
    if (!oldestKey) break;
    evictFinanceMemoryKey(oldestKey);
  }
}

/**
 * Computes deterministic yet jittered TTL for S2 entries (270s - 330s).
 */
export function computeFinanceJitteredTtl(
  baseSeconds: number = S2_BASE_TTL_SECONDS,
  jitterRange: number = S2_JITTER_SECONDS
): number {
  const min = baseSeconds - Math.floor(jitterRange / 2);
  const offset = Math.floor(Math.random() * jitterRange);
  return min + offset;
}

/**
 * Normalizes parameter objects/strings into a compact hash/slug.
 */
export function normalizeParamsHash(params?: Record<string, unknown> | string | null): string {
  if (!params) return "default";
  if (typeof params === "string") {
    const cleaned = params.trim().replace(/[^a-zA-Z0-9_-]/g, "_");
    return cleaned.length > 0 ? cleaned : "default";
  }
  const keys = Object.keys(params).sort();
  if (keys.length === 0) return "default";
  const parts = keys.map((k) => `${k}=${String(params[k] ?? "")}`);
  return parts.join("&");
}

/**
 * Returns canonical tenant-isolated cache key format:
 * t:{schoolId}:v1:finance:{resource}:{paramsHash} (PF-R45)
 */
export function getFinanceCacheKey(
  schoolId: string,
  resource: string,
  params?: Record<string, unknown> | string | null
): string {
  if (!schoolId || typeof schoolId !== "string" || schoolId.trim() === "") {
    throw new Error("Invalid schoolId provided for finance cache");
  }
  if (!resource || typeof resource !== "string" || resource.trim() === "") {
    throw new Error("Invalid resource name provided for finance cache");
  }
  const cleanSchool = schoolId.trim();
  const cleanResource = resource.trim().toLowerCase();
  const paramsHash = normalizeParamsHash(params);
  return `t:${cleanSchool}:v1:finance:${cleanResource}:${paramsHash}`;
}

/**
 * Retrieves cached S2 finance resource.
 * Checks Memory L1 first, then Redis L2.
 */
export async function getCachedFinanceData<T>(
  schoolId: string,
  resource: string,
  params?: Record<string, unknown> | string | null
): Promise<T | null> {
  if (!schoolId || !resource) return null;
  ensureCacheInvalidationSubscriber();
  const key = getFinanceCacheKey(schoolId, resource, params);

  // 1. Memory L1 Check (refresh LRU insertion order & purge expired entry + tag links)
  const memEntry = financeMemoryL1.get(key);
  if (memEntry) {
    if (Date.now() < memEntry.expiresAt) {
      financeMemoryL1.delete(key);
      financeMemoryL1.set(key, memEntry);
      return memEntry.data as T;
    }
    evictFinanceMemoryKey(key);
  }

  // 2. Redis L2 Check (if configured and available)
  if (isRedisAvailable()) {
    try {
      const raw = await redis.get(key);
      if (raw) {
        const parsed = JSON.parse(raw) as T;
        trimMemoryCacheIfNeeded();
        const fallbackTag = `school:${schoolId}`;
        financeMemoryL1.set(key, {
          data: parsed,
          expiresAt: Date.now() + 60_000,
          tags: [fallbackTag],
        });
        if (!memoryTagIndex.has(fallbackTag)) {
          memoryTagIndex.set(fallbackTag, new Set());
        }
        memoryTagIndex.get(fallbackTag)!.add(key);
        return parsed;
      }
    } catch (err) {
      recordRedisFailure(err);
      // Redis down or unreachable — fallback gracefully to fresh DB query
    }
  }

  return null;
}

/**
 * Stores finance data with jittered 5-minute TTL and associates tag index.
 */
export async function setCachedFinanceData<T>(
  schoolId: string,
  resource: string,
  data: T,
  options?: {
    params?: Record<string, unknown> | string | null;
    tags?: string[];
    ttlSeconds?: number;
  }
): Promise<void> {
  if (!schoolId || !resource || data === undefined || data === null) return;
  ensureCacheInvalidationSubscriber();
  const key = getFinanceCacheKey(schoolId, resource, options?.params);
  const ttlSeconds = options?.ttlSeconds ?? computeFinanceJitteredTtl();
  const tags = options?.tags || [`school:${schoolId}`];

  // Clean prior tag links if key is being overwritten before re-indexing
  evictFinanceMemoryKey(key);

  // 1. Populate Memory L1 with bounded 60s TTL (matching dashboard/school L1 staleness window)
  trimMemoryCacheIfNeeded();
  const l1TtlSeconds = Math.min(MAX_MEMORY_L1_TTL_SECONDS, ttlSeconds);
  financeMemoryL1.set(key, {
    data,
    expiresAt: Date.now() + l1TtlSeconds * 1000,
    tags,
  });

  // Index tags in memory
  for (const tag of tags) {
    if (!memoryTagIndex.has(tag)) {
      memoryTagIndex.set(tag, new Set());
    }
    memoryTagIndex.get(tag)!.add(key);
  }

  // 2. Populate Redis L2
  if (isRedisAvailable()) {
    try {
      await redis.setex(key, ttlSeconds, JSON.stringify(data));

      // Register key in Redis sets for each tag (with 10-minute TTL to automatically sweep)
      for (const tag of tags) {
        const tagKey = `t:${schoolId}:v1:tag:${tag}`;
        await redis.sadd(tagKey, key);
        await redis.expire(tagKey, ttlSeconds + 300);
      }
    } catch (err) {
      recordRedisFailure(err);
      // Redis offline — L1 memory still serves request
    }
  }
}

/**
 * Invalidates finance cache entries matching specified tags for a school.
 * Never purges globally (PF-R41).
 */
export async function invalidateFinanceTags(
  schoolId: string,
  tags: string[]
): Promise<void> {
  if (!schoolId || !tags || tags.length === 0) return;

  const keysToDelete = new Set<string>();
  const tenantPrefix = `t:${schoolId}:`;

  // 1. Resolve keys from Memory L1 Tag Index strictly scoped to this schoolId
  for (const tag of tags) {
    const keys = memoryTagIndex.get(tag);
    if (keys) {
      for (const k of Array.from(keys)) {
        if (!k.startsWith(tenantPrefix)) continue;
        keysToDelete.add(k);
        evictFinanceMemoryKey(k);
      }
    }
  }

  // 2. Resolve keys from Redis Tag Sets & broadcast cross-process L1 invalidation
  if (isRedisAvailable()) {
    try {
      for (const tag of tags) {
        const tagKey = `t:${schoolId}:v1:tag:${tag}`;
        const redisKeys = await redis.smembers(tagKey);
        const scopedRedisKeys = (redisKeys || []).filter((rk) => rk.startsWith(tenantPrefix));
        if (scopedRedisKeys.length > 0) {
          for (const rk of scopedRedisKeys) {
            keysToDelete.add(rk);
          }
          await redis.del(...scopedRedisKeys);
        }
        await redis.del(tagKey);
      }
    } catch (err) {
      recordRedisFailure(err);
      // Redis error handled gracefully
    }
    await publishCacheInvalidation({ kind: "finance", schoolId, tags });
  }

  // Also clean up any lingering memory entries found in Redis
  for (const k of keysToDelete) {
    if (k.startsWith(tenantPrefix)) {
      evictFinanceMemoryKey(k);
    }
  }
}

/**
 * Single-flight read-through helper coalescing concurrent cache misses
 * per (schoolId, resource, params) onto one DB computation.
 */
export async function getOrComputeFinanceData<T>(
  schoolId: string,
  resource: string,
  computeFn: () => Promise<T>,
  options?: {
    params?: Record<string, unknown> | string | null;
    tags?: string[];
    ttlSeconds?: number;
  }
): Promise<T> {
  const cached = await getCachedFinanceData<T>(schoolId, resource, options?.params);
  if (cached !== null) {
    return cached;
  }

  const key = getFinanceCacheKey(schoolId, resource, options?.params);
  const existingFlight = inFlightFinance.get(key);
  if (existingFlight) {
    return existingFlight as Promise<T>;
  }

  const promise = (async () => {
    try {
      const value = await computeFn();
      if (value !== undefined && value !== null) {
        await setCachedFinanceData(schoolId, resource, value, options);
      }
      return value;
    } finally {
      inFlightFinance.delete(key);
    }
  })();

  inFlightFinance.set(key, promise);
  return promise;
}

/**
 * Convenience helper to invalidate general finance tags on payments/reversals.
 */
export async function invalidateFinanceOnPayment(
  schoolId: string,
  invoiceIds?: string[]
): Promise<void> {
  const tags = [
    `school:${schoolId}`,
    `fin:payments:${schoolId}`,
    `fin:dues:${schoolId}`,
    `fin:accounts:${schoolId}`,
    `fin:concessions:${schoolId}`,
  ];
  if (invoiceIds && invoiceIds.length > 0) {
    for (const invId of invoiceIds) {
      tags.push(`fin:${invId}`);
    }
  }
  await invalidateFinanceTags(schoolId, tags);
}

/**
 * Testing helper: resets memory L1, tag index, and single-flight map
 */
export function _resetFinanceMemoryCache(): void {
  financeMemoryL1.clear();
  memoryTagIndex.clear();
  inFlightFinance.clear();
}

export function _getFinanceMemoryStats() {
  return {
    entries: financeMemoryL1.size,
    tagIndexSize: memoryTagIndex.size,
    inFlight: inFlightFinance.size,
  };
}
