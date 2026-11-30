// SchoolMitra Production Service Worker (PWA Spec 3.2 - Privacy Hardened)
const CACHE_VERSION = "schoolmitra-v3";
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const EXAMS_CACHE = `${CACHE_VERSION}-exams`;

const isDevHost =
  self.location.hostname === "localhost" ||
  self.location.hostname === "127.0.0.1" ||
  self.location.hostname === "[::1]";

// If running on localhost / development, immediately self-unregister and skip caching
if (isDevHost) {
  self.addEventListener("install", () => self.skipWaiting());
  self.addEventListener("activate", (event) => {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
        .then(() => self.registration.unregister())
    );
  });
}

// Derive basePath dynamically so sw.js works at both "/" and "/educore"
const SW_BASE_PATH = self.location.pathname
  .replace(/\/sw\.js$/, "")
  .replace(/\/+$/, "");

function stripBasePath(pathname) {
  if (!SW_BASE_PATH) return pathname;
  if (pathname === SW_BASE_PATH) return "/";
  return pathname.startsWith(`${SW_BASE_PATH}/`)
    ? pathname.slice(SW_BASE_PATH.length)
    : pathname;
}

// Strictly restricted precache assets: NO authenticated pages or student data
const PRECACHE_ASSETS = [
  `${SW_BASE_PATH}/offline`,
  `${SW_BASE_PATH}/icon.svg`,
  `${SW_BASE_PATH}/icon-192.png`,
  `${SW_BASE_PATH}/icon-512.png`,
  `${SW_BASE_PATH}/apple-touch-icon.png`,
  `${SW_BASE_PATH}/manifest.json`,
  `${SW_BASE_PATH}/favicon.ico`,
];

self.addEventListener("install", (event) => {
  if (isDevHost) return;
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) =>
      Promise.allSettled(
        PRECACHE_ASSETS.map(async (assetUrl) => {
          const response = await fetch(assetUrl, { cache: "no-cache" });
          if (response.ok && !response.redirected) {
            await cache.put(assetUrl, response);
          }
        })
      )
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  if (isDevHost) return;
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => !k.startsWith(CACHE_VERSION))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Clear all runtime and authenticated caches on sign-out or handle skip-waiting
self.addEventListener("message", (event) => {
  if (event.data?.type === "CLEAR_AUTH_CACHE") {
    event.waitUntil(
      caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  } else if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  // In development environments (localhost), do not intercept ANY requests
  if (isDevHost) {
    return;
  }

  // Only consider safe, idempotent GET requests
  if (event.request.method !== "GET") {
    return;
  }

  const url = new URL(event.request.url);

  // 1. Exclude third-party APIs (Razorpay, S3 external endpoints)
  if (url.origin !== self.location.origin || url.hostname.includes("razorpay")) {
    return;
  }

  const appPath = stripBasePath(url.pathname);

  // Never intercept or cache Next.js App Router dynamic _rsc flight payloads
  if (url.searchParams.has("_rsc")) {
    return;
  }

  // 2a. Offline examination datesheets and released admit card PDFs (UX-P03): Network-first with cache fallback
  if (
    appPath.startsWith("/api/admit-cards/") ||
    appPath.startsWith("/api/exams/datesheet") ||
    appPath.startsWith("/api/report-cards/") ||
    url.pathname.startsWith("/api/report-cards/")
  ) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const contentType = response.headers.get("content-type") || "";
          if (
            response.ok &&
            response.status === 200 &&
            !response.redirected &&
            !contentType.includes("text/html")
          ) {
            const clone = response.clone();
            caches.open(EXAMS_CACHE).then((cache) => cache.put(event.request, clone));
          }
          return response;
        })
        .catch(() => {
          return caches.match(event.request).then((cached) => {
            return (
              cached ||
              new Response(
                JSON.stringify({ error: "Offline: Examination resource not available in cache." }),
                { status: 503, headers: { "Content-Type": "application/json" } }
              )
            );
          });
        })
    );
    return;
  }

  // 2b. /api/* pass-through: NEVER cache general ERP API endpoints
  if (appPath.startsWith("/api/")) {
    return;
  }

  // 3. Static immutable assets (_next/static/*): Cache-First with robust network fallback
  if (appPath.startsWith("/_next/static/")) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request)
          .then((response) => {
            if (response.ok && response.status === 200 && !response.redirected) {
              const contentType = response.headers.get("content-type") || "";
              if (!contentType.includes("text/html")) {
                const clone = response.clone();
                caches.open(STATIC_CACHE).then((cache) => cache.put(event.request, clone));
              }
            }
            return response;
          })
          .catch(() => {
            return cached || new Response("Asset fetch failed", { status: 408 });
          });
      })
    );
    return;
  }

  // 4. Document / Page navigations: Network-only with /offline fallback.
  // CRITICAL PRIVACY RULE: NEVER cache authenticated HTML document navigations.
  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(async () => {
        const offlinePage = await caches.match(`${SW_BASE_PATH}/offline`);
        return (
          offlinePage ||
          new Response("Offline - Please connect to the internet", {
            status: 503,
            headers: { "Content-Type": "text/html" },
          })
        );
      })
    );
    return;
  }
});
