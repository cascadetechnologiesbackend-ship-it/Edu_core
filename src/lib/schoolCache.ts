import { redis, isRedisAvailable, recordRedisFailure } from "./rateLimiter";
import { db } from "@schoolmitra/database";
import { schools } from "@schoolmitra/database/schema";
import { eq } from "drizzle-orm";
import {
  ensureCacheInvalidationSubscriber,
  publishCacheInvalidation,
  registerCacheInvalidationListener,
} from "./cacheInvalidationBus";

const SCHOOL_CACHE_PREFIX = "cache:school:";
const REDIS_TTL_SECONDS = 300; // 5 minutes in Redis
const MEMORY_TTL_MS = 60_000; // 1 minute in memory
const DB_FALLBACK_TTL_MS = 60_000; // 1 minute fallback TTL when Redis is offline (prevents 10s thrashing locally)

// Local memory L1 cache
interface MemoryCacheEntry {
  data: any;
  expiresAt: number;
  isStale?: boolean;
}
const memoryCache = new Map<string, MemoryCacheEntry>();

registerCacheInvalidationListener("school", (event) => {
  if (event.kind !== "school") return;
  if (event.schoolId === "*") {
    memoryCache.clear();
  } else {
    memoryCache.delete(event.schoolId);
  }
});

registerCacheInvalidationListener("all_flush", () => {
  memoryCache.clear();
});

async function deletePrefixNonBlocking(pattern: string): Promise<void> {
  if (typeof (redis as { scanStream?: unknown }).scanStream !== "function") {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const stream = redis.scanStream({ match: pattern, count: 200 });
    const pendingDeletes: Promise<unknown>[] = [];
    stream.on("data", (keys: string[]) => {
      if (Array.isArray(keys) && keys.length > 0) {
        pendingDeletes.push(redis.del(...keys));
      }
    });
    stream.on("end", () => {
      Promise.all(pendingDeletes).then(() => resolve(), reject);
    });
    stream.on("error", (err) => reject(err));
  });
}

/**
 * Invalidate school cache across Redis, memory, and pub/sub subscribers.
 */
export async function invalidateSchoolCache(schoolId?: string): Promise<void> {
  ensureCacheInvalidationSubscriber();
  if (schoolId) {
    memoryCache.delete(schoolId);
    if (isRedisAvailable()) {
      try {
        await redis.del(`${SCHOOL_CACHE_PREFIX}${schoolId}`);
        await publishCacheInvalidation({ kind: "school", schoolId });
      } catch (err) {
        recordRedisFailure(err);
      }
    }
  } else {
    memoryCache.clear();
    if (isRedisAvailable()) {
      try {
        await deletePrefixNonBlocking(`${SCHOOL_CACHE_PREFIX}*`);
        await publishCacheInvalidation({ kind: "school", schoolId: "*" });
      } catch (err) {
        recordRedisFailure(err);
      }
    }
  }
}

/**
 * Fetches and caches school metadata with Redis + L1 Memory + DB Fallback.
 */
export async function getCachedSchool(schoolId: string) {
  ensureCacheInvalidationSubscriber();
  const now = Date.now();

  // 1. Check L1 memory cache
  const local = memoryCache.get(schoolId);
  if (local && local.expiresAt > now) {
    return local.data;
  }

  // 2. Try Redis L2 cache if circuit breaker allows
  let redisAvailable = isRedisAvailable();
  if (redisAvailable) {
    try {
      const raw = await redis.get(`${SCHOOL_CACHE_PREFIX}${schoolId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        memoryCache.set(schoolId, { data: parsed, expiresAt: now + MEMORY_TTL_MS });
        return parsed;
      }
    } catch (err) {
      recordRedisFailure(err);
      redisAvailable = false;
    }
  }

  // 3. Fallback to direct DB query
  const school = await db.query.schools.findFirst({
    where: eq(schools.id, schoolId),
  });

  if (!school) {
    return null;
  }

  // 4. Update caches
  if (redisAvailable && isRedisAvailable()) {
    try {
      await redis.set(
        `${SCHOOL_CACHE_PREFIX}${schoolId}`,
        JSON.stringify(school),
        "EX",
        REDIS_TTL_SECONDS,
      );
      memoryCache.set(schoolId, {
        data: school,
        expiresAt: now + MEMORY_TTL_MS,
      });
    } catch (err) {
      recordRedisFailure(err);
      // Redis write failure - use fallback TTL
      memoryCache.set(schoolId, {
        data: school,
        expiresAt: now + DB_FALLBACK_TTL_MS,
        isStale: true,
      });
    }
  } else {
    // Redis unavailable: Reduced TTL with staleness flag
    memoryCache.set(schoolId, {
      data: school,
      expiresAt: now + DB_FALLBACK_TTL_MS,
      isStale: true,
    });
  }

  return school;
}
