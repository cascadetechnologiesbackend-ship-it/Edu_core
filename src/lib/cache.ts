import { redis, isRedisAvailable, recordRedisFailure } from "./rateLimiter";
import {
  ensureCacheInvalidationSubscriber,
  publishCacheInvalidation,
  registerCacheInvalidationListener,
} from "./cacheInvalidationBus";

const MAX_MEMORY_ENTRIES = 500;
const memoryCache = new Map<string, { value: unknown; expiresAt: number }>();

registerCacheInvalidationListener("tenant_key", (event) => {
  if (event.kind === "tenant_key") {
    memoryCache.delete(event.key);
  }
});

registerCacheInvalidationListener("all_flush", () => {
  memoryCache.clear();
});

function assertTenantScopedKey(key: string): string {
  if (!key || !/^t:[^:\s]+:/.test(key)) {
    throw new Error(
      `[SECURITY] Unscoped cache key rejected ("${key}"). Keys must start with "t:<schoolId>:".`,
    );
  }
  return key;
}

export function buildTenantCacheKey(schoolId: string, namespace: string, identifier: string): string {
  if (!schoolId || schoolId.trim() === "") {
    throw new Error("schoolId is required to build a tenant-scoped cache key");
  }
  return `t:${schoolId.trim()}:${namespace}:${identifier}`;
}

function trimMemoryCacheIfNeeded(): void {
  if (memoryCache.size < MAX_MEMORY_ENTRIES) return;
  const now = Date.now();
  for (const [k, v] of memoryCache.entries()) {
    if (v.expiresAt <= now) memoryCache.delete(k);
  }
  while (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (!oldest) break;
    memoryCache.delete(oldest);
  }
}

/**
 * Tenant-enforced cache wrapper over L1 memory + Redis/Valkey with Pub/Sub invalidation.
 */
export async function getCached<T>(key: string): Promise<T | null> {
  assertTenantScopedKey(key);
  ensureCacheInvalidationSubscriber();

  const local = memoryCache.get(key);
  if (local) {
    if (Date.now() < local.expiresAt) {
      memoryCache.delete(key);
      memoryCache.set(key, local);
      return local.value as T;
    }
    memoryCache.delete(key);
  }

  if (!isRedisAvailable()) return null;

  try {
    const data = await redis.get(key);
    if (!data) return null;
    const parsed = JSON.parse(data) as T;
    trimMemoryCacheIfNeeded();
    memoryCache.set(key, { value: parsed, expiresAt: Date.now() + 60_000 });
    return parsed;
  } catch (err) {
    recordRedisFailure(err);
    return null;
  }
}

export async function setCached(
  key: string,
  value: unknown,
  ttlSeconds = 3600,
): Promise<void> {
  assertTenantScopedKey(key);
  ensureCacheInvalidationSubscriber();

  trimMemoryCacheIfNeeded();
  memoryCache.delete(key);
  memoryCache.set(key, {
    value,
    expiresAt: Date.now() + Math.min(60, ttlSeconds) * 1000,
  });

  if (!isRedisAvailable()) return;

  try {
    await redis.set(key, JSON.stringify(value), "EX", ttlSeconds);
  } catch (err) {
    recordRedisFailure(err);
  }
}

export async function invalidateCache(key: string): Promise<void> {
  assertTenantScopedKey(key);
  memoryCache.delete(key);

  if (!isRedisAvailable()) return;

  try {
    await redis.del(key);
    await publishCacheInvalidation({ kind: "tenant_key", key });
  } catch (err) {
    recordRedisFailure(err);
  }
}
