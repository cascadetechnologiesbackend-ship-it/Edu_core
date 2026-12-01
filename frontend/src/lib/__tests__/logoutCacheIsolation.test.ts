import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  clearClientRuntimeCaches,
  registerQueryClient,
  syncServiceWorkerSessionScope,
} from "@/lib/clientCacheLifecycle";
import { getScopeIdentityKey, queryKeys } from "@/lib/queryKeys";
import { modulePrepCoordinator, resetModulePrepCache } from "@/lib/modulePrepEngine";

const { signOutMock } = vi.hoisted(() => ({
  signOutMock: vi.fn(async () => ({ url: "/login" })),
}));

vi.mock("next-auth/react", async () => {
  const React = await import("react");
  return {
    signOut: signOutMock,
    SessionContext: React.createContext(null),
  };
});

class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  clear() {
    this.store.clear();
  }
  getItem(key: string) {
    return this.store.has(key) ? this.store.get(key)! : null;
  }
  key(index: number) {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  setItem(key: string, value: string) {
    this.store.set(key, String(value));
  }
}

const originalWindow = globalThis.window;
const originalNavigator = globalThis.navigator;
const originalCaches = (globalThis as { caches?: unknown }).caches;

describe("Phase P3: Tenant-Scoped Query Keys & Logout/Impersonation Cache Isolation", () => {
  let localStorageMock: MemoryStorage;
  let sessionStorageMock: MemoryStorage;
  const postMessageMock = vi.fn();
  const cachesDeleteMock = vi.fn(async () => true);

  beforeEach(() => {
    signOutMock.mockClear();
    postMessageMock.mockClear();
    cachesDeleteMock.mockClear();
    localStorageMock = new MemoryStorage();
    sessionStorageMock = new MemoryStorage();

    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: localStorageMock,
        sessionStorage: sessionStorageMock,
        caches: {
          keys: vi.fn(async () => ["educore-static-v1", "educore-runtime"]),
          delete: cachesDeleteMock,
        },
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "navigator", {
      value: {
        serviceWorker: {
          controller: {
            postMessage: postMessageMock,
          },
        },
        connection: { effectiveType: "4g", saveData: false },
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, "caches", {
      value: (globalThis.window as unknown as { caches: unknown }).caches,
      configurable: true,
      writable: true,
    });

    resetModulePrepCache();
  });

  afterEach(() => {
    resetModulePrepCache();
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
    Object.defineProperty(globalThis, "caches", {
      value: originalCaches,
      configurable: true,
      writable: true,
    });
  });

  it("isolates React Query keys cleanly by schoolId, userId, and role", () => {
    const scopeSchoolA = { schoolId: "school-a", userId: "parent-1", role: "PARENT" };
    const scopeSchoolB = { schoolId: "school-b", userId: "parent-1", role: "PARENT" };
    const scopeOtherUser = { schoolId: "school-a", userId: "parent-2", role: "PARENT" };
    const scopeTeacher = { schoolId: "school-a", userId: "user-1", role: "TEACHER" };
    const scopeAdmin = { schoolId: "school-a", userId: "user-1", role: "SCHOOL_ADMIN" };

    expect(queryKeys.parentFeed(scopeSchoolA, "stu-1")).not.toEqual(
      queryKeys.parentFeed(scopeSchoolB, "stu-1"),
    );
    expect(queryKeys.parentFeed(scopeSchoolA, "stu-1")).not.toEqual(
      queryKeys.parentFeed(scopeOtherUser, "stu-1"),
    );
    expect(queryKeys.teacherFeed(scopeTeacher, "self")).not.toEqual(
      queryKeys.teacherFeed(scopeAdmin, "self"),
    );
    expect(getScopeIdentityKey(scopeSchoolA)).toBe("parent-1:school-a:PARENT");
  });

  it("clears QueryClient, ModulePrepEngine, volatile PII storage, SW caches, and sessionStorage", async () => {
    const qc = new QueryClient();
    registerQueryClient(qc);
    qc.setQueryData(
      queryKeys.parentFeed({ schoolId: "school-a", userId: "u1", role: "PARENT" }, "stu-1"),
      [{ id: "card-1" }],
    );
    expect(qc.getQueryCache().getAll()).toHaveLength(1);

    const prefetch = vi.fn();
    modulePrepCoordinator.enqueue("/students", { prefetch }, "SCHOOL_ADMIN");
    expect(modulePrepCoordinator.getStats().prefetchedCount).toBe(1);

    // Seed volatile PII & non-PII flags
    localStorageMock.setItem("edu_counter_recent_students", JSON.stringify([{ id: "stu-1" }]));
    localStorageMock.setItem("edu.recent.students", JSON.stringify(["Aarav"]));
    localStorageMock.setItem("edu_last_voucher_mode_INCOME", "CASH");
    localStorageMock.setItem("academics_tab", "subjects");
    localStorageMock.setItem("edu.pwa.installed", "true");
    sessionStorageMock.setItem("activeTab", "fees");

    const refresh = vi.fn();
    await clearClientRuntimeCaches({
      purgeServiceWorker: true,
      clearOfflineQueues: true,
      router: { refresh },
    });

    expect(qc.getQueryCache().getAll()).toHaveLength(0);
    expect(modulePrepCoordinator.getStats().prefetchedCount).toBe(0);
    expect(localStorageMock.getItem("edu_counter_recent_students")).toBeNull();
    expect(localStorageMock.getItem("edu.recent.students")).toBeNull();
    expect(localStorageMock.getItem("edu_last_voucher_mode_INCOME")).toBeNull();
    expect(localStorageMock.getItem("academics_tab")).toBeNull();
    expect(localStorageMock.getItem("edu.pwa.installed")).toBe("true");
    expect(sessionStorageMock.length).toBe(0);
    expect(postMessageMock).toHaveBeenCalledWith({ type: "CLEAR_AUTH_CACHE" });
    expect(cachesDeleteMock).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("executes runtime cache purge inside secureSignOut before next-auth signOut", async () => {
    const { secureSignOut } = await import("@/lib/authClient");
    const qc = new QueryClient();
    registerQueryClient(qc);
    qc.setQueryData(["tenant", "school-1", "test"], { secret: true });
    localStorageMock.setItem("edu_counter_recent_students", "secret");

    await secureSignOut({ callbackUrl: "/login" });

    expect(qc.getQueryCache().getAll()).toHaveLength(0);
    expect(localStorageMock.getItem("edu_counter_recent_students")).toBeNull();
    expect(postMessageMock).toHaveBeenCalledWith({ type: "CLEAR_AUTH_CACHE" });
    expect(signOutMock).toHaveBeenCalledWith({ callbackUrl: "/login" });
  });

  it("wires server-side HttpOnly cookie revocation and cache wipe into ImpersonationBanner", () => {
    const bannerSrc = readFileSync(
      path.resolve(__dirname, "../../components/platform/ImpersonationBanner.tsx"),
      "utf8",
    );
    expect(bannerSrc).toContain("/api/super-admin/impersonation/exit");
    expect(bannerSrc).toContain("clearClientRuntimeCaches");
  });

  it("purges SW caches on any authenticated identity transition, impersonation start, and syncs session scope (R4)", async () => {
    await syncServiceWorkerSessionScope("user-a:school-1:STUDENT");
    expect(postMessageMock).toHaveBeenCalledWith({
      type: "SET_SESSION_SCOPE",
      scopeKey: "user-a:school-1:STUDENT",
    });

    const providersSrc = readFileSync(
      path.resolve(__dirname, "../../components/providers/Providers.tsx"),
      "utf8",
    );
    expect(providersSrc).toContain("purgeServiceWorker: true");
    expect(providersSrc).toContain("clearOfflineQueues: true");
    expect(providersSrc).toContain("syncServiceWorkerSessionScope");

    const schoolMgmtSrc = readFileSync(
      path.resolve(__dirname, "../../app/(super-admin)/super-admin/schools/SchoolManagementClient.tsx"),
      "utf8",
    );
    expect(schoolMgmtSrc).toContain("startImpersonationAction");
    expect(schoolMgmtSrc).toContain("purgeServiceWorker: true");
  });
});
