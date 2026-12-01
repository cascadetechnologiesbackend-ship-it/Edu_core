import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

interface ListenerMap {
  [event: string]: Array<(event: any) => void>;
}

function createSwHarness(scriptUrl: string) {
  const listeners: ListenerMap = {};
  const cacheMap = new Map<string, Map<string, Response>>();

  const cachesApi = {
    async keys() {
      return Array.from(cacheMap.keys());
    },
    async open(name: string) {
      if (!cacheMap.has(name)) cacheMap.set(name, new Map());
      const bucket = cacheMap.get(name)!;
      return {
        async put(req: Request | string, res: Response) {
          const url = typeof req === "string" ? req : req.url;
          bucket.set(url, res);
        },
        async addAll(urls: string[]) {
          for (const u of urls) bucket.set(u, new Response("cached"));
        },
        async match(req: Request | string) {
          const url = typeof req === "string" ? req : req.url;
          return bucket.get(url);
        },
      };
    },
    async delete(name: string) {
      return cacheMap.delete(name);
    },
    async match(req: Request | string) {
      const targetUrl = typeof req === "string" ? req : req.url;
      for (const bucket of cacheMap.values()) {
        if (bucket.has(targetUrl)) return bucket.get(targetUrl);
        // Support path matching for `/offline` checks
        const pathname = targetUrl.startsWith("http")
          ? new URL(targetUrl).pathname
          : targetUrl;
        if (bucket.has(pathname)) return bucket.get(pathname);
      }
      return undefined;
    },
  };

  const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));
  const selfMock: any = {
    location: new URL(scriptUrl),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => {}) },
    registration: { unregister: vi.fn(async () => true) },
    addEventListener(type: string, cb: (ev: any) => void) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type]!.push(cb);
    },
  };

  const swSource = readFileSync(
    path.resolve(__dirname, "../../../public/sw.js"),
    "utf8",
  );

  vm.runInNewContext(swSource, {
    self: selfMock,
    caches: cachesApi,
    fetch: fetchMock,
    URL,
    Response,
    Request,
    Promise,
  });

  async function dispatchFetch(request: {
    url: string;
    method?: string;
    mode?: string;
  }): Promise<{ intercepted: boolean; response?: Response }> {
    let waitPromise: Promise<Response> | null = null;
    const backgroundWaiters: Promise<unknown>[] = [];
    const ev = {
      request: {
        url: request.url,
        method: request.method ?? "GET",
        mode: request.mode ?? "cors",
      },
      respondWith(p: Promise<Response>) {
        waitPromise = p;
      },
      waitUntil(p: Promise<unknown>) {
        backgroundWaiters.push(p);
      },
    };
    for (const handler of listeners.fetch ?? []) {
      handler(ev);
    }
    if (!waitPromise) return { intercepted: false };
    const response = await waitPromise;
    if (backgroundWaiters.length > 0) {
      await Promise.all(backgroundWaiters);
    }
    return { intercepted: true, response };
  }

  async function dispatchActivate() {
    const waiters: Promise<unknown>[] = [];
    for (const handler of listeners.activate ?? []) {
      handler({
        waitUntil(p: Promise<unknown>) {
          waiters.push(p);
        },
      });
    }
    await Promise.all(waiters);
  }

  async function dispatchMessage(data: unknown) {
    const waiters: Promise<unknown>[] = [];
    for (const handler of listeners.message ?? []) {
      handler({
        data,
        waitUntil(p: Promise<unknown>) {
          waiters.push(p);
        },
      });
    }
    await Promise.all(waiters);
  }

  return {
    cacheMap,
    fetchMock,
    selfMock,
    dispatchFetch,
    dispatchActivate,
    dispatchMessage,
  };
}

describe("Phase P5: Service Worker & Static Cache Hygiene", () => {
  it("strips SW_BASE_PATH (/educore), deletes outdated caches on activate, and wipes all on CLEAR_AUTH_CACHE", async () => {
    const sw = createSwHarness("https://school.example.com/educore/sw.js");
    await sw.cacheMap.set("schoolmitra-v3-static", new Map([["old", new Response("stale")]]));
    await sw.cacheMap.set("schoolmitra-v4-static", new Map());

    await sw.dispatchActivate();
    expect(sw.cacheMap.has("schoolmitra-v3-static")).toBe(false);
    expect(sw.cacheMap.has("schoolmitra-v4-static")).toBe(true);

    // Sub-path immutable static chunk hits STATIC_CACHE
    const staticRes = await sw.dispatchFetch({
      url: "https://school.example.com/educore/_next/static/chunks/app.js",
    });
    expect(staticRes.intercepted).toBe(true);
    expect(sw.cacheMap.get("schoolmitra-v4-static")?.has("https://school.example.com/educore/_next/static/chunks/app.js")).toBe(true);

    // Logout CLEAR_AUTH_CACHE purges everything
    await sw.dispatchMessage({ type: "CLEAR_AUTH_CACHE" });
    expect(sw.cacheMap.size).toBe(0);
  });

  it("never caches general API routes, RSC payloads, POST requests, or authenticated HTML navigations", async () => {
    const sw = createSwHarness("https://school.example.com/educore/sw.js");

    // General API request passes straight to network (never intercepted into CacheStorage)
    const apiRes = await sw.dispatchFetch({
      url: "https://school.example.com/educore/api/teacher/feed",
    });
    expect(apiRes.intercepted).toBe(false);

    // Dynamic _rsc payload passes straight to network
    const rscRes = await sw.dispatchFetch({
      url: "https://school.example.com/educore/students?_rsc=1abcd",
    });
    expect(rscRes.intercepted).toBe(false);

    // POST request never intercepted
    const postRes = await sw.dispatchFetch({
      url: "https://school.example.com/educore/api/report-cards/123",
      method: "POST",
    });
    expect(postRes.intercepted).toBe(false);

    // HTML navigation passes network-only without caching response HTML; falls back to /educore/offline on failure
    sw.fetchMock.mockResolvedValueOnce(
      new Response("<html><body>Private Dashboard</body></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
    );
    const navRes = await sw.dispatchFetch({
      url: "https://school.example.com/educore/dashboard",
      mode: "navigate",
    });
    expect(navRes.intercepted).toBe(true);
    expect(sw.cacheMap.size).toBe(0);

    // Offline fallback resolves stripped `/educore/offline` asset when network rejects
    const staticBucket = await (async () => {
      const m = new Map<string, Response>();
      sw.cacheMap.set("schoolmitra-v4-static", m);
      m.set("/educore/offline", new Response("<html>Offline Fallback</html>", { status: 200 }));
      return m;
    })();
    void staticBucket;
    sw.fetchMock.mockRejectedValueOnce(new Error("net::ERR_INTERNET_DISCONNECTED"));
    const offlineNav = await sw.dispatchFetch({
      url: "https://school.example.com/educore/dashboard",
      mode: "navigate",
    });
    expect(await offlineNav.response?.text()).toContain("Offline Fallback");
  });

  it("requires valid active session scope, blocks redirected HTML, and supports offline admit/report cards", async () => {
    const sw = createSwHarness("https://school.example.com/sw.js");

    // 1. Without active session scope, refuse writing to EXAMS_CACHE
    sw.fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "rc-anon" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    await sw.dispatchFetch({
      url: "https://school.example.com/api/report-cards/rc-anon",
    });
    expect(sw.cacheMap.get("schoolmitra-v4-exams")?.size ?? 0).toBe(0);

    // 2. Establish authenticated scope
    await sw.dispatchMessage({ type: "SET_SESSION_SCOPE", scopeKey: "stu-1:school-a:STUDENT" });

    // Simulate 307 redirect to /login returning HTML with response.ok = true
    const redirectedHtml = new Response("<html>Login</html>", {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
    Object.defineProperty(redirectedHtml, "redirected", { value: true });
    sw.fetchMock.mockResolvedValueOnce(redirectedHtml);

    await sw.dispatchFetch({
      url: "https://school.example.com/api/report-cards/rc-1",
    });
    expect(sw.cacheMap.get("schoolmitra-v4-exams")?.size ?? 0).toBe(0);

    // 3. Valid non-redirected admit/report card response gets cached in EXAMS_CACHE and serves offline for same user
    sw.fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "rc-1", score: "A+" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    await sw.dispatchFetch({
      url: "https://school.example.com/api/report-cards/rc-1",
    });
    expect(
      sw.cacheMap
        .get("schoolmitra-v4-exams")
        ?.has("https://school.example.com/api/report-cards/rc-1"),
    ).toBe(true);

    sw.fetchMock.mockRejectedValueOnce(new Error("offline"));
    const offlineReport = await sw.dispatchFetch({
      url: "https://school.example.com/api/report-cards/rc-1",
    });
    expect(offlineReport.response?.status).toBe(200);
    expect(await offlineReport.response?.json()).toEqual({ id: "rc-1", score: "A+" });
  });

  it("blocks late in-flight responses after session switch and purges EXAMS_CACHE across accounts (R4)", async () => {
    const sw = createSwHarness("https://school.example.com/sw.js");
    await sw.dispatchMessage({ type: "SET_SESSION_SCOPE", scopeKey: "stu-a:school-a:STUDENT" });

    // Start slow in-flight admit-card request for Student A
    let resolveLateResponse!: (res: Response) => void;
    sw.fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveLateResponse = resolve;
        }),
    );

    const pendingFetchPromise = sw.dispatchFetch({
      url: "https://school.example.com/api/admit-cards/stu-a/exam-1/pdf",
    });

    // Account switches directly from Student A -> Student B while A's request is still in flight
    await sw.dispatchMessage({ type: "SET_SESSION_SCOPE", scopeKey: "stu-b:school-a:STUDENT" });

    // Late response for Student A finally completes
    resolveLateResponse(
      new Response("PDF-STUDENT-A-SECRET", {
        status: 200,
        headers: { "content-type": "application/pdf" },
      }),
    );
    await pendingFetchPromise;
    await new Promise((r) => setTimeout(r, 15));

    // Must NOT have repopulated EXAMS_CACHE for Student B
    expect(
      sw.cacheMap
        .get("schoolmitra-v4-exams")
        ?.has("https://school.example.com/api/admit-cards/stu-a/exam-1/pdf") ?? false,
    ).toBe(false);

    // Offline access as Student B must fail closed (503) rather than exposing Student A's admit card
    sw.fetchMock.mockRejectedValueOnce(new Error("offline"));
    const probeB = await sw.dispatchFetch({
      url: "https://school.example.com/api/admit-cards/stu-a/exam-1/pdf",
    });
    expect(probeB.response?.status).toBe(503);

    // Seed an exam doc under Student B, then logout (CLEAR_AUTH_CACHE) -> offline probe rejects 503
    sw.fetchMock.mockResolvedValueOnce(
      new Response("PDF-STUDENT-B", { status: 200, headers: { "content-type": "application/pdf" } }),
    );
    await sw.dispatchFetch({
      url: "https://school.example.com/api/admit-cards/stu-b/exam-1/pdf",
    });
    expect(sw.cacheMap.get("schoolmitra-v4-exams")?.size).toBeGreaterThan(0);

    await sw.dispatchMessage({ type: "CLEAR_AUTH_CACHE" });
    expect(sw.cacheMap.get("schoolmitra-v4-exams")).toBeUndefined();
    sw.fetchMock.mockRejectedValueOnce(new Error("offline"));
    const probeAnon = await sw.dispatchFetch({
      url: "https://school.example.com/api/admit-cards/stu-b/exam-1/pdf",
    });
    expect(probeAnon.response?.status).toBe(503);
  });

  it("configures immutable static headers and no-store API/SW headers in next.config.mjs", async () => {
    const configMod = await import("../../../next.config.mjs");
    const headerRules = await configMod.default.headers();

    const staticRule = headerRules.find((r: any) => r.source === "/_next/static/:path*");
    const swRule = headerRules.find((r: any) => r.source === "/sw.js");
    const apiRule = headerRules.find((r: any) => r.source === "/api/:path*");

    expect(staticRule?.headers).toContainEqual({
      key: "Cache-Control",
      value: "public, max-age=31536000, immutable",
    });
    expect(swRule?.headers).toContainEqual({
      key: "Cache-Control",
      value: "no-cache, no-store, must-revalidate",
    });
    expect(apiRule?.headers).toContainEqual({
      key: "Cache-Control",
      value: "private, no-store, no-cache, must-revalidate",
    });
  });
});
