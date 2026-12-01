import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildScopePrefix, getScopeIdentityKey } from "../queryKeys";
import {
  clearClientRuntimeCaches,
  getEffectiveSessionScopeOverride,
  hasVolatileClientStorage,
  registerQueryClient,
  setEffectiveSessionScopeOverride,
  subscribeEffectiveSessionScopeOverride,
} from "../clientCacheLifecycle";

describe("Client cache lifecycle & impersonation scope isolation (AG-02)", () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    setEffectiveSessionScopeOverride(null);
  });

  afterEach(() => {
    setEffectiveSessionScopeOverride(null);
    if (originalWindow === undefined) {
      delete (globalThis as any).window;
    } else {
      (globalThis as any).window = originalWindow;
    }
  });

  it("distinguishes native role scopes from impersonated tenant scopes in identity & query keys", () => {
    const platformKey = getScopeIdentityKey({
      userId: "sa-1",
      schoolId: null,
      role: "SUPER_ADMIN",
    });
    const impSchoolA = getScopeIdentityKey({
      userId: "sa-1",
      schoolId: "school-a",
      role: "SCHOOL_ADMIN",
      isImpersonating: true,
    });
    const impSchoolB = getScopeIdentityKey({
      userId: "sa-1",
      schoolId: "school-b",
      role: "SCHOOL_ADMIN",
      isImpersonating: true,
    });
    const realAdminA = getScopeIdentityKey({
      userId: "sa-1",
      schoolId: "school-a",
      role: "SCHOOL_ADMIN",
    });

    expect(platformKey).toBe("sa-1:public:SUPER_ADMIN");
    expect(impSchoolA).toBe("sa-1:school-a:SCHOOL_ADMIN:imp");
    expect(impSchoolB).toBe("sa-1:school-b:SCHOOL_ADMIN:imp");
    expect(realAdminA).toBe("sa-1:school-a:SCHOOL_ADMIN");
    expect(new Set([platformKey, impSchoolA, impSchoolB, realAdminA]).size).toBe(4);

    expect(
      buildScopePrefix({
        userId: "sa-1",
        schoolId: "school-a",
        role: "SCHOOL_ADMIN",
        isImpersonating: true,
      }),
    ).toEqual(["tenant", "school-a", "user", "sa-1", "role", "SCHOOL_ADMIN", "imp"]);
  });

  it("notifies external subscribers when impersonation scope override switches between schools", () => {
    const listener = vi.fn();
    const unsub = subscribeEffectiveSessionScopeOverride(listener);

    setEffectiveSessionScopeOverride({
      userId: "sa-1",
      schoolId: "school-a",
      role: "SCHOOL_ADMIN",
      isImpersonating: true,
    });
    expect(getEffectiveSessionScopeOverride()?.schoolId).toBe("school-a");
    expect(listener).toHaveBeenCalledTimes(1);

    // Same scope does not emit duplicate churn
    setEffectiveSessionScopeOverride({
      userId: "sa-1",
      schoolId: "school-a",
      role: "SCHOOL_ADMIN",
      isImpersonating: true,
    });
    expect(listener).toHaveBeenCalledTimes(1);

    // Switching directly from School A to School B triggers listener immediately
    setEffectiveSessionScopeOverride({
      userId: "sa-1",
      schoolId: "school-b",
      role: "SCHOOL_ADMIN",
      isImpersonating: true,
    });
    expect(listener).toHaveBeenCalledTimes(2);

    unsub();
  });

  it("detects volatile storage left from expired sessions and purges QueryClient + storages + SW", async () => {
    const lsMap = new Map<string, string>([
      ["edu_last_voucher_school-a", "V-101"],
      ["academics_tab", "exams"],
      ["theme", "dark"],
    ]);
    const ssMap = new Map<string, string>([["draft_note", "hello"]]);
    const deletedCaches: string[] = [];
    const postMessage = vi.fn();

    const cachesMock = {
      keys: async () => ["schoolmitra-v4-exams", "schoolmitra-v4-static"],
      delete: async (name: string) => {
        deletedCaches.push(name);
        return true;
      },
    };
    (globalThis as any).window = {
      localStorage: {
        get length() {
          return lsMap.size;
        },
        key: (i: number) => Array.from(lsMap.keys())[i] ?? null,
        getItem: (k: string) => lsMap.get(k) ?? null,
        removeItem: (k: string) => {
          lsMap.delete(k);
        },
      },
      sessionStorage: {
        get length() {
          return ssMap.size;
        },
        clear: () => ssMap.clear(),
      },
      caches: cachesMock,
    };
    vi.stubGlobal("navigator", {
      serviceWorker: {
        controller: { postMessage },
        getRegistrations: async () => [],
      },
    });
    vi.stubGlobal("caches", cachesMock);

    const mockQueryClient = { clear: vi.fn() } as any;
    registerQueryClient(mockQueryClient);

    expect(hasVolatileClientStorage()).toBe(true);

    await clearClientRuntimeCaches({ purgeServiceWorker: true, clearOfflineQueues: false });

    expect(mockQueryClient.clear).toHaveBeenCalledTimes(1);
    expect(lsMap.has("edu_last_voucher_school-a")).toBe(false);
    expect(lsMap.has("academics_tab")).toBe(false);
    expect(lsMap.has("theme")).toBe(true); // Non-volatile UX theme preserved
    expect(ssMap.size).toBe(0);
    expect(postMessage).toHaveBeenCalledWith({ type: "CLEAR_AUTH_CACHE" });
    expect(deletedCaches).toEqual(["schoolmitra-v4-exams", "schoolmitra-v4-static"]);
    expect(hasVolatileClientStorage()).toBe(false);

    vi.unstubAllGlobals();
  });
});
