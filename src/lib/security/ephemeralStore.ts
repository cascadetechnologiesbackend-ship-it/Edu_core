import { getRedisClient } from "../redisConnection";

const MAX_DEV_ENTRIES = 5_000;

interface MemEntry {
  value: string;
  expiresAt: number;
}

const g = globalThis as unknown as {
  __schoolmitraEphemeralMem?: Map<string, MemEntry>;
};

function getMemMap(): Map<string, MemEntry> {
  if (!g.__schoolmitraEphemeralMem) {
    g.__schoolmitraEphemeralMem = new Map();
  }
  const map = g.__schoolmitraEphemeralMem;
  if (map.size > MAX_DEV_ENTRIES) {
    const now = Date.now();
    for (const [k, v] of map.entries()) {
      if (v.expiresAt <= now) map.delete(k);
    }
    if (map.size > MAX_DEV_ENTRIES) {
      map.clear();
    }
  }
  return map;
}

function isProdRuntime(): boolean {
  return (
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  );
}

function hasRedisEnv(): boolean {
  return Boolean(
    process.env.VALKEY_URL ||
      process.env.REDIS_URL ||
      ((process.env.VALKEY_HOST || process.env.REDIS_HOST) &&
        (process.env.VALKEY_PORT || process.env.REDIS_PORT)),
  );
}

async function getReadyRedis() {
  if (!hasRedisEnv()) {
    if (isProdRuntime()) {
      throw new Error(
        "FATAL: REDIS_URL / VALKEY_URL is required for ephemeral OTP and token storage in production.",
      );
    }
    return null;
  }
  try {
    const client = getRedisClient();
    if (client.status !== "ready" && client.status !== "connecting") {
      await client.connect();
    }
    if (client.status === "ready") {
      return client;
    }
    if (isProdRuntime()) {
      throw new Error("FATAL: Redis/Valkey unavailable for ephemeral OTP/token store in production.");
    }
    return null;
  } catch (err) {
    if (isProdRuntime()) {
      throw new Error(
        `FATAL: Redis/Valkey ephemeral store failure in production: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    return null;
  }
}

export async function ephemeralSet(key: string, value: string, ttlSeconds: number): Promise<void> {
  const safeTtl = Math.max(1, Math.ceil(ttlSeconds));
  const redis = await getReadyRedis();
  if (redis) {
    await redis.set(key, value, "EX", safeTtl);
    return;
  }
  getMemMap().set(key, { value, expiresAt: Date.now() + safeTtl * 1000 });
}

export async function ephemeralGet(key: string): Promise<string | null> {
  const redis = await getReadyRedis();
  if (redis) {
    return await redis.get(key);
  }
  const entry = getMemMap().get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    getMemMap().delete(key);
    return null;
  }
  return entry.value;
}

export async function ephemeralDelete(key: string): Promise<void> {
  const redis = await getReadyRedis();
  if (redis) {
    await redis.del(key);
    return;
  }
  getMemMap().delete(key);
}

/** Atomic counter increment with TTL set on first write (sliding window / hourly cap). */
export async function ephemeralIncr(key: string, ttlSeconds: number): Promise<number> {
  const safeTtl = Math.max(1, Math.ceil(ttlSeconds));
  const redis = await getReadyRedis();
  if (redis) {
    const count = await redis.incr(key);
    if (count === 1) {
      await redis.expire(key, safeTtl);
    }
    return count;
  }
  const map = getMemMap();
  const now = Date.now();
  const existing = map.get(key);
  if (!existing || existing.expiresAt <= now) {
    map.set(key, { value: "1", expiresAt: now + safeTtl * 1000 });
    return 1;
  }
  const next = (parseInt(existing.value, 10) || 0) + 1;
  existing.value = String(next);
  return next;
}

/** Test helper to clear dev/test fallback memory cleanly between test cases. */
export function __resetEphemeralStoreForTest(): void {
  g.__schoolmitraEphemeralMem?.clear();
}
