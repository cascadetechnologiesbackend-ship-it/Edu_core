import { redis, isRedisAvailable, recordRedisFailure } from "./rateLimiter";

export const CACHE_INVALIDATE_CHANNEL = "educore:cache:invalidate";

export type CacheInvalidationEvent =
  | { kind: "dashboard"; schoolId: string }
  | { kind: "finance"; schoolId: string; tags: string[] }
  | { kind: "school"; schoolId: string | "*" }
  | { kind: "tenant_key"; key: string };

type InvalidationListener = (event: CacheInvalidationEvent) => void;

const listeners = new Map<CacheInvalidationEvent["kind"], Set<InvalidationListener>>();
let sharedSubscriber: ReturnType<typeof redis.duplicate> | null = null;
let subscriberConnecting = false;
let subscriberSubscribed = false;

export function registerCacheInvalidationListener(
  kind: CacheInvalidationEvent["kind"],
  listener: InvalidationListener,
): () => void {
  let set = listeners.get(kind);
  if (!set) {
    set = new Set();
    listeners.set(kind, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
}

function dispatchInvalidationEvent(event: CacheInvalidationEvent): void {
  const handlers = listeners.get(event.kind);
  if (!handlers) return;
  for (const fn of handlers) {
    try {
      fn(event);
    } catch {
      // Never allow one cache listener error to break other listeners
    }
  }
}

export function ensureCacheInvalidationSubscriber(): void {
  if (typeof window !== "undefined") return;
  if (subscriberSubscribed || subscriberConnecting) return;
  if (!isRedisAvailable()) return;
  if (typeof (redis as { duplicate?: unknown }).duplicate !== "function") return;

  subscriberConnecting = true;
  try {
    const sub = redis.duplicate();
    sharedSubscriber = sub;

    sub.on("error", (err) => {
      recordRedisFailure(err);
      subscriberConnecting = false;
      subscriberSubscribed = false;
    });

    sub.on("end", () => {
      subscriberConnecting = false;
      subscriberSubscribed = false;
      if (sharedSubscriber === sub) {
        sharedSubscriber = null;
      }
    });

    sub.on("message", (channel, rawMessage) => {
      if (channel !== CACHE_INVALIDATE_CHANNEL || !rawMessage) return;
      try {
        const parsed = JSON.parse(rawMessage) as CacheInvalidationEvent;
        if (parsed && typeof parsed.kind === "string") {
          dispatchInvalidationEvent(parsed);
        }
      } catch {
        // Ignore malformed messages
      }
    });

    sub.subscribe(CACHE_INVALIDATE_CHANNEL, (err) => {
      subscriberConnecting = false;
      if (err) {
        recordRedisFailure(err);
        subscriberSubscribed = false;
        try {
          sub.disconnect();
        } catch {}
        if (sharedSubscriber === sub) sharedSubscriber = null;
        return;
      }
      subscriberSubscribed = true;
    });
  } catch (err) {
    subscriberConnecting = false;
    subscriberSubscribed = false;
    recordRedisFailure(err);
  }
}

export async function publishCacheInvalidation(
  event: CacheInvalidationEvent,
): Promise<void> {
  if (typeof window !== "undefined") return;
  ensureCacheInvalidationSubscriber();
  if (!isRedisAvailable()) return;

  try {
    if (typeof (redis as { publish?: unknown }).publish === "function") {
      await redis.publish(CACHE_INVALIDATE_CHANNEL, JSON.stringify(event));
    }
  } catch (err) {
    recordRedisFailure(err);
  }
}

export function _dispatchCacheInvalidationForTests(
  event: CacheInvalidationEvent,
): void {
  dispatchInvalidationEvent(event);
}

export function _resetCacheInvalidationBusForTests(): void {
  if (sharedSubscriber) {
    try {
      sharedSubscriber.disconnect();
    } catch {}
  }
  sharedSubscriber = null;
  subscriberConnecting = false;
  subscriberSubscribed = false;
}
