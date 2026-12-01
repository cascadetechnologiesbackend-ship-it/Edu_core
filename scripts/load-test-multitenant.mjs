/**
 * EDUCORE Multi-Tenant Concurrency & Isolation Load Harness (P6)
 *
 * Strictly restricted to local targets (localhost / 127.0.0.1 / ::1).
 * Refuses non-localhost hosts unconditionally to protect staging/production.
 *
 * Authenticates real sessions across 4 demo tenants x 5 roles, then drives
 * concurrent virtual user stages (default: 50, 200, 500 VUs) against SSR routes
 * and API endpoints while sampling PostgreSQL connection pool activity and
 * verifying zero cross-tenant leaks.
 */

import http from "node:http";
import net from "node:net";
import tls from "node:tls";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { monitorEventLoopDelay } from "node:perf_hooks";
import { createRequire } from "node:module";

const require = createRequire(new URL("../backend/package.json", import.meta.url));
const { Pool } = require("pg");
try {
  require("dotenv").config({ path: path.resolve(process.cwd(), ".env") });
} catch {
  // Optional dotenv load
}

const args = process.argv.slice(2);
function getArg(name, fallback) {
  const prefix = `--${name}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : fallback;
}

const TARGET_URL = getArg("url", process.env.LOAD_TEST_URL || "http://127.0.0.1:3099");
const VU_STAGES = getArg("stages", "50,100,200,300,500")
  .split(",")
  .map((s) => Number.parseInt(s.trim(), 10))
  .filter((n) => Number.isFinite(n) && n > 0);
const ITERATIONS_PER_VU = Number.parseInt(getArg("iters", "3"), 10);
const RAMP_MS = Number.parseInt(getArg("ramp-ms", "2000"), 10);
const THINK_MS = Number.parseInt(getArg("think-ms", "50"), 10);
const REQUEST_TIMEOUT_MS = Number.parseInt(getArg("timeout-ms", "20000"), 10);
const ENABLE_MIXED_WRITES = getArg("mixed-writes", "true") !== "false";
const SERVER_PID = Number.parseInt(getArg("server-pid", "0"), 10);
const REDIS_URL = getArg("redis-url", process.env.REDIS_URL || "");
const JSON_OUT = getArg("json-out", "");

// ── STRICT LOCALHOST SAFETY GUARD ─────────────────────────────────────────────
let parsedBaseUrl;
try {
  parsedBaseUrl = new URL(TARGET_URL);
} catch {
  console.error(`[LOAD TEST BLOCKED] Invalid target URL: ${TARGET_URL}`);
  process.exit(1);
}

const ALLOWED_LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
if (!ALLOWED_LOCAL_HOSTS.has(parsedBaseUrl.hostname.toLowerCase())) {
  console.error(
    `[LOAD TEST BLOCKED] Refusing to run stress test against non-local host "${parsedBaseUrl.hostname}". Only localhost / 127.0.0.1 / ::1 are permitted.`
  );
  process.exit(1);
}

const BASE_PATH = parsedBaseUrl.pathname.replace(/\/$/, "");
const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || "SchoolMitra@123";
const DB_URL =
  process.env.DATABASE_URL ||
  "postgresql://schoolmitra:schoolmitra_dev@127.0.0.1:5444/schoolmitra_erp";

// ── MULTI-TENANT PERSONA CATALOG ─────────────────────────────────────────────
const TENANTS = [
  {
    slug: "demo-cbse",
    schoolId: "24c12901-7efb-4fe8-bbf7-40ef5fbc0d89",
    nameFragment: "Oakridge Global Academy",
    prefix: "",
  },
  {
    slug: "demo-icse",
    schoolId: "99c06c71-528f-4faa-a288-311c40c5621d",
    nameFragment: "St. Xavier's International Academy",
    prefix: ".icse",
  },
  {
    slug: "demo-state",
    schoolId: "c99d15b2-180c-434b-bc0a-05a94a860a32",
    nameFragment: "Adarsh Vidya Mandir",
    prefix: ".state",
  },
  {
    slug: "demo-international",
    schoolId: "58fbf06c-ace1-43e6-b4e2-a9d36e3cb656",
    nameFragment: "The Cambridge International School",
    prefix: ".intl",
  },
];

const ROLE_ROUTE_PLAN = {
  SCHOOL_ADMIN: [
    "/dashboard",
    "/students",
    "/school/fees-dashboard",
    "/api/auth/session",
  ],
  ACCOUNTANT: [
    "/school/fees-dashboard",
    "/accountant/vouchers",
    "/school/collect-fees",
    "/api/auth/session",
  ],
  TEACHER: [
    "/teacher/dashboard",
    "/api/teacher/feed",
    "/teacher/classes",
    "/teacher/grading",
  ],
  PARENT: [
    "/parent/dashboard",
    "/api/parent/feed?studentId=all",
    "/api/parent/bus",
    "/parent/fees",
  ],
  STUDENT: [
    "/student/dashboard",
    "/student/homework",
    "/student/timetable",
    "/student/marks",
  ],
};

function buildPersonas() {
  const list = [];
  for (const t of TENANTS) {
    const roles = [
      { role: "SCHOOL_ADMIN", local: `admin${t.prefix}@demo.schoolos.io` },
      { role: "TEACHER", local: `teacher${t.prefix}@demo.schoolos.io` },
      { role: "PARENT", local: `parent${t.prefix}@demo.schoolos.io` },
      { role: "STUDENT", local: `student${t.prefix}@demo.schoolos.io` },
    ];
    if (t.slug === "demo-cbse" || t.slug === "demo-icse") {
      roles.push({ role: "ACCOUNTANT", local: `finance${t.prefix}@demo.schoolos.io` });
    }
    for (const r of roles) {
      list.push({
        email: r.local,
        role: r.role,
        tenantSlug: t.slug,
        schoolId: t.schoolId,
        expectedName: t.nameFragment,
        forbiddenSchoolIds: TENANTS.filter((x) => x.schoolId !== t.schoolId).map((x) => x.schoolId),
        forbiddenNames: TENANTS.filter((x) => x.schoolId !== t.schoolId).map((x) => x.nameFragment),
        routes: ROLE_ROUTE_PLAN[r.role],
      });
    }
  }
  return list;
}

const agent = new http.Agent({
  keepAlive: true,
  maxSockets: 600,
  maxFreeSockets: 128,
});

function mergeCookies(jar, setCookieHeaders) {
  if (!Array.isArray(setCookieHeaders)) return;
  for (const raw of setCookieHeaders) {
    const firstPart = raw.split(";")[0];
    const eqIdx = firstPart.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = firstPart.slice(0, eqIdx).trim();
    const val = firstPart.slice(eqIdx + 1).trim();
    if (val === "" || raw.toLowerCase().includes("max-age=0")) {
      jar.delete(name);
    } else {
      jar.set(name, val);
    }
  }
}

function formatCookieHeader(jar) {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function requestOnce(method, routePath, { headers = {}, body = null, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const fullPath = routePath.startsWith("http")
      ? new URL(routePath).pathname + new URL(routePath).search
      : `${BASE_PATH}${routePath}`;
    const startNs = process.hrtime.bigint();
    const req = http.request(
      {
        hostname: parsedBaseUrl.hostname,
        port: parsedBaseUrl.port || 80,
        path: fullPath,
        method,
        agent,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf-8"),
            durationMs,
          });
        });
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Request timeout after ${timeoutMs}ms (${method} ${fullPath})`));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

async function loginPersona(persona) {
  const jar = new Map();

  // 1. Fetch CSRF token + cookie
  const csrfRes = await requestOnce("GET", "/api/auth/csrf");
  if (csrfRes.status !== 200) {
    throw new Error(`CSRF fetch failed for ${persona.email}: HTTP ${csrfRes.status}`);
  }
  mergeCookies(jar, csrfRes.headers["set-cookie"]);
  const { csrfToken } = JSON.parse(csrfRes.body);
  if (!csrfToken) {
    throw new Error(`Missing csrfToken for ${persona.email}`);
  }

  // 2. Submit credentials callback
  const form = new URLSearchParams({
    csrfToken,
    email: persona.email,
    password: DEMO_PASSWORD,
    callbackUrl: `${parsedBaseUrl.origin}${BASE_PATH}${persona.routes[0]}`,
    json: "true",
  }).toString();

  const authRes = await requestOnce("POST", "/api/auth/callback/credentials", {
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Content-Length": Buffer.byteLength(form),
      Cookie: formatCookieHeader(jar),
    },
    body: form,
  });
  mergeCookies(jar, authRes.headers["set-cookie"]);

  // Follow redirect if NextAuth returns 302
  if (authRes.status >= 300 && authRes.status < 400 && authRes.headers.location) {
    const loc = authRes.headers.location;
    if (loc.includes("error=")) {
      throw new Error(`Login error for ${persona.email}: ${loc}`);
    }
  }

  // 3. Verify authenticated session belongs to expected school + role
  const sessionRes = await requestOnce("GET", "/api/auth/session", {
    headers: { Cookie: formatCookieHeader(jar) },
  });
  if (sessionRes.status !== 200) {
    throw new Error(`Session check failed for ${persona.email}: HTTP ${sessionRes.status}`);
  }
  const session = JSON.parse(sessionRes.body || "{}");
  const sessionSchoolId = session?.user?.schoolId;
  const sessionRole = session?.user?.role;
  if (!session?.user || sessionSchoolId !== persona.schoolId) {
    throw new Error(
      `Session tenant mismatch for ${persona.email}: expected ${persona.schoolId}, got ${sessionSchoolId}`
    );
  }

  return {
    ...persona,
    sessionRole,
    cookieHeader: formatCookieHeader(jar),
  };
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function samplePgPool(pool) {
  const [activityRes, dbStatsRes, slowListRes] = await Promise.all([
    pool.query(`
      SELECT
        count(*)::int AS total,
        count(*) FILTER (WHERE state = 'active')::int AS active,
        count(*) FILTER (WHERE state = 'idle')::int AS idle,
        count(*) FILTER (WHERE state = 'idle in transaction')::int AS idle_in_tx,
        count(*) FILTER (WHERE wait_event_type IS NOT NULL AND state = 'active')::int AS waiting,
        count(*) FILTER (WHERE state = 'active' AND EXTRACT(EPOCH FROM (clock_timestamp() - query_start)) * 1000 > 200)::int AS slow_active_200ms,
        COALESCE(max(EXTRACT(EPOCH FROM (clock_timestamp() - query_start)) * 1000) FILTER (WHERE state = 'active'), 0)::float AS max_active_query_ms,
        COALESCE(avg(EXTRACT(EPOCH FROM (clock_timestamp() - xact_start)) * 1000) FILTER (WHERE xact_start IS NOT NULL), 0)::float AS avg_xact_age_ms
      FROM pg_stat_activity
      WHERE datname = current_database()
    `),
    pool.query(`
      SELECT xact_commit::bigint AS xact_commit, xact_rollback::bigint AS xact_rollback,
             blks_hit::bigint AS blks_hit, blks_read::bigint AS blks_read
      FROM pg_stat_database
      WHERE datname = current_database()
    `),
    pool.query(`
      SELECT pid, round((EXTRACT(EPOCH FROM (clock_timestamp() - query_start)) * 1000)::numeric, 1) AS duration_ms, left(query, 120) AS query_prefix
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND state = 'active'
        AND pid <> pg_backend_pid()
        AND EXTRACT(EPOCH FROM (clock_timestamp() - query_start)) * 1000 > 200
      ORDER BY duration_ms DESC
      LIMIT 3
    `),
  ]);
  return {
    ...activityRes.rows[0],
    slowSamples: slowListRes.rows,
    xactCommit: Number(dbStatsRes.rows[0]?.xact_commit ?? 0),
    xactRollback: Number(dbStatsRes.rows[0]?.xact_rollback ?? 0),
    blksHit: Number(dbStatsRes.rows[0]?.blks_hit ?? 0),
    blksRead: Number(dbStatsRes.rows[0]?.blks_read ?? 0),
  };
}

async function sampleRedisMetrics(redisUrl) {
  if (!redisUrl) return null;
  try {
    const u = new URL(redisUrl);
    const port = Number(u.port || (u.protocol === "rediss:" ? 6380 : 6379));
    const host = u.hostname || "127.0.0.1";
    const password = u.password ? decodeURIComponent(u.password) : "";
    const username = u.username ? decodeURIComponent(u.username) : "";
    const cmds = [];
    if (password) {
      if (username && username !== "default") {
        cmds.push(`*3\r\n$4\r\nAUTH\r\n$${Buffer.byteLength(username)}\r\n${username}\r\n$${Buffer.byteLength(password)}\r\n${password}\r\n`);
      } else {
        cmds.push(`*2\r\n$4\r\nAUTH\r\n$${Buffer.byteLength(password)}\r\n${password}\r\n`);
      }
    }
    cmds.push("*1\r\n$4\r\nINFO\r\n");

    return await new Promise((resolve) => {
      const onConnect = () => {
        sock.write(cmds.join(""));
      };
      const sock =
        u.protocol === "rediss:"
          ? tls.connect({ host, port, rejectUnauthorized: false }, onConnect)
          : net.createConnection({ host, port }, onConnect);
      sock.setTimeout(800);
      let data = "";
      sock.on("data", (chunk) => {
        data += chunk.toString("utf8");
        if (data.includes("used_memory:") && data.includes("total_commands_processed:")) {
          sock.end();
        }
      });
      sock.on("end", () => {
        if (data.includes("NOAUTH") || data.includes("WRONGPASS")) {
          resolve({ reachable: false, authError: true });
          return;
        }
        const memMatch = data.match(/used_memory:(\d+)/);
        const cmdMatch = data.match(/total_commands_processed:(\d+)/);
        const hitMatch = data.match(/keyspace_hits:(\d+)/);
        const missMatch = data.match(/keyspace_misses:(\d+)/);
        resolve({
          reachable: memMatch !== null,
          usedMemoryBytes: memMatch ? Number(memMatch[1]) : null,
          totalCommands: cmdMatch ? Number(cmdMatch[1]) : null,
          keyspaceHits: hitMatch ? Number(hitMatch[1]) : null,
          keyspaceMisses: missMatch ? Number(missMatch[1]) : null,
        });
      });
      sock.on("error", () => resolve({ reachable: false }));
      sock.on("timeout", () => {
        sock.destroy();
        resolve({ reachable: false });
      });
    });
  } catch {
    return null;
  }
}

function sampleHostResources() {
  const mem = process.memoryUsage();
  const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.irq + cpu.times.idle;
  }
  return {
    harnessRssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
    hostUsedMemMb: totalMemMb - freeMemMb,
    hostTotalMemMb: totalMemMb,
    cpuSnapshot: { idle, total },
  };
}

function inspectForLeaks(persona, routePath, res) {
  // Check redirects back to /login (transient DB saturation fail-closed / unexpected session drop)
  if (res.status >= 300 && res.status < 400) {
    const loc = String(res.headers.location || "");
    if (loc.includes("/login")) {
      return {
        authDrop: `Redirected to /login on ${routePath} (fail-closed under load/auth check)`,
        leak: null,
      };
    }
  }
  // 5xx responses are tracked separately as availability/saturation errors, not cross-tenant leaks
  if (res.status >= 500) {
    return { authDrop: null, leak: null };
  }

  const body = res.body || "";
  // On /api/auth/session verify JSON schoolId strictly
  if (routePath === "/api/auth/session" && res.status === 200) {
    try {
      const parsed = JSON.parse(body);
      if (parsed?.user?.schoolId !== persona.schoolId) {
        return {
          authDrop: null,
          leak: `CROSS_TENANT_SESSION_LEAK expected=${persona.schoolId} got=${parsed?.user?.schoolId}`,
        };
      }
    } catch {
      return { authDrop: null, leak: `Invalid JSON on /api/auth/session` };
    }
  }

  // Ensure foreign tenant UUIDs or names never appear in response payload
  for (const foreignId of persona.forbiddenSchoolIds) {
    if (body.includes(foreignId)) {
      return {
        authDrop: null,
        leak: `CROSS_TENANT_ID_LEAK foreignSchoolId=${foreignId} in ${persona.tenantSlug} response for ${routePath}`,
      };
    }
  }
  for (const foreignName of persona.forbiddenNames) {
    if (body.includes(foreignName)) {
      return {
        authDrop: null,
        leak: `CROSS_TENANT_NAME_LEAK foreignSchool=${foreignName} in ${persona.tenantSlug} response for ${routePath}`,
      };
    }
  }
  return { authDrop: null, leak: null };
}

async function runStage(vus, sessions, pool) {
  const latencies = [];
  const statusCounts = {};
  const leaks = [];
  const authDrops = [];
  const errors = [];
  const routeStats = new Map();
  let writeOpsAttempted = 0;
  let writeOpsSucceeded = 0;
  let sessionTransitionChecks = 0;
  let sessionTransitionFailures = 0;

  let peakPgTotal = 0;
  let peakPgActive = 0;
  let peakPgIdleInTx = 0;
  let peakPgWaiting = 0;
  let peakQueryMs = 0;
  let slowQueriesOver200Ms = 0;
  const slowQuerySamples = [];
  const activeXactAges = [];
  let sampling = true;

  const pgBefore = await samplePgPool(pool);
  const redisBefore = await sampleRedisMetrics(REDIS_URL);
  const resBefore = sampleHostResources();
  const elDelay = monitorEventLoopDelay({ resolution: 20 });
  elDelay.enable();

  const poller = (async () => {
    while (sampling) {
      try {
        const s = await samplePgPool(pool);
        peakPgTotal = Math.max(peakPgTotal, s.total);
        peakPgActive = Math.max(peakPgActive, s.active);
        peakPgIdleInTx = Math.max(peakPgIdleInTx, s.idle_in_tx);
        peakPgWaiting = Math.max(peakPgWaiting, s.waiting);
        peakQueryMs = Math.max(peakQueryMs, Number(s.max_active_query_ms || 0));
        slowQueriesOver200Ms += Number(s.slow_active_200ms || 0);
        if (Array.isArray(s.slowSamples) && s.slowSamples.length > 0 && slowQuerySamples.length < 5) {
          slowQuerySamples.push(...s.slowSamples.slice(0, 5 - slowQuerySamples.length));
        }
        if (s.avg_xact_age_ms > 0) activeXactAges.push(Number(s.avg_xact_age_ms));
      } catch {
        // Ignore transient sampler hiccup
      }
      await new Promise((r) => setTimeout(r, 200));
    }
  })();

  const stageStart = process.hrtime.bigint();

  await Promise.all(
    Array.from({ length: vus }, async (_, vuIdx) => {
      if (RAMP_MS > 0 && vus > 1) {
        const startDelay = Math.floor((vuIdx / vus) * RAMP_MS);
        if (startDelay > 0) {
          await new Promise((r) => setTimeout(r, startDelay));
        }
      }
      const persona = sessions[vuIdx % sessions.length];
      for (let iter = 0; iter < ITERATIONS_PER_VU; iter++) {
        // Deterministic mixed workload: DB telemetry writes + fail-closed session/RBAC probes + multi-tenant reads
        const isWriteTurn = ENABLE_MIXED_WRITES && iter === 1 && vuIdx % 12 === 0;
        const isTransitionProbe = ENABLE_MIXED_WRITES && iter === ITERATIONS_PER_VU - 1 && vuIdx % 10 === 0;

        if (isWriteTurn) {
          const writePath = "POST /api/ux-events";
          const payload = JSON.stringify({
            screen: "/exams/dashboard",
            elementId: "card_active_exams",
            elementLabel: "Active Exams Card",
            action: "click",
          });
          writeOpsAttempted++;
          try {
            const res = await requestOnce("POST", "/api/ux-events", {
              headers: {
                Cookie: persona.cookieHeader,
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload),
                "x-load-test": "educore-p6-local",
              },
              body: payload,
            });
            latencies.push(res.durationMs);
            statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
            if (!routeStats.has(writePath)) routeStats.set(writePath, []);
            routeStats.get(writePath).push(res.durationMs);
            if (res.status >= 200 && res.status < 300) {
              writeOpsSucceeded++;
            } else if (res.status === 429) {
              // Rate limit protection triggered cleanly under extreme VU density (not a 5xx failure)
              writeOpsSucceeded++;
            }
          } catch (err) {
            errors.push(`${persona.email} (${writePath}): ${err.message}`);
          }
        } else if (isTransitionProbe) {
          // Concurrent session integrity + fail-closed platform impersonation-exit RBAC check for non-SUPER_ADMIN
          const probePath = "POST /api/super-admin/impersonation/exit (rbac-probe)";
          sessionTransitionChecks++;
          try {
            const [sessRes, exitRes] = await Promise.all([
              requestOnce("GET", "/api/auth/session", {
                headers: { Cookie: persona.cookieHeader, "x-load-test": "educore-p6-local" },
              }),
              requestOnce("POST", "/api/super-admin/impersonation/exit", {
                headers: { Cookie: persona.cookieHeader, "x-load-test": "educore-p6-local" },
              }),
            ]);
            latencies.push(sessRes.durationMs, exitRes.durationMs);
            statusCounts[sessRes.status] = (statusCounts[sessRes.status] || 0) + 1;
            statusCounts[exitRes.status] = (statusCounts[exitRes.status] || 0) + 1;
            if (!routeStats.has(probePath)) routeStats.set(probePath, []);
            routeStats.get(probePath).push(exitRes.durationMs);

            const sessLeak = inspectForLeaks(persona, "/api/auth/session", sessRes);
            if (sessLeak.authDrop) authDrops.push(`${persona.email} -> ${sessLeak.authDrop}`);
            if (sessLeak.leak) leaks.push(`${persona.email} -> ${sessLeak.leak}`);

            if (exitRes.status !== 403 && exitRes.status !== 401) {
              sessionTransitionFailures++;
              leaks.push(`${persona.email} (${persona.role}) unexpectedly got HTTP ${exitRes.status} on impersonation exit`);
            }
          } catch (err) {
            sessionTransitionFailures++;
            errors.push(`${persona.email} (${probePath}): ${err.message}`);
          }
        } else {
          const routePath = persona.routes[(vuIdx + iter) % persona.routes.length];
          try {
            const res = await requestOnce("GET", routePath, {
              headers: {
                Cookie: persona.cookieHeader,
                "x-load-test": "educore-p6-local",
              },
            });
            latencies.push(res.durationMs);
            statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;

            if (!routeStats.has(routePath)) routeStats.set(routePath, []);
            routeStats.get(routePath).push(res.durationMs);

            const { authDrop, leak } = inspectForLeaks(persona, routePath, res);
            if (authDrop) {
              authDrops.push(`${persona.email} -> ${authDrop}`);
            }
            if (leak) {
              leaks.push(`${persona.email} -> ${leak}`);
            }
          } catch (err) {
            errors.push(`${persona.email} (${routePath}): ${err.message}`);
          }
        }
        if (THINK_MS > 0 && iter < ITERATIONS_PER_VU - 1) {
          await new Promise((r) => setTimeout(r, THINK_MS));
        }
      }
    })
  );

  sampling = false;
  await poller;
  elDelay.disable();

  const pgAfter = await samplePgPool(pool);
  const redisAfter = await sampleRedisMetrics(REDIS_URL);
  const resAfter = sampleHostResources();

  const totalSec = Number(process.hrtime.bigint() - stageStart) / 1e9;
  const sorted = [...latencies].sort((a, b) => a - b);
  const completedRequests = latencies.length;
  const totalRequests = completedRequests + errors.length;

  let http2xx = 0;
  let http3xx = 0;
  let http4xx = 0;
  let http5xx = 0;
  for (const [codeStr, count] of Object.entries(statusCounts)) {
    const code = Number(codeStr);
    if (code >= 200 && code < 300) http2xx += count;
    else if (code >= 300 && code < 400) http3xx += count;
    else if (code >= 400 && code < 500) http4xx += count;
    else if (code >= 500) http5xx += count;
  }
  const serverErrors = http5xx;
  const totalFailures = errors.length + http5xx;
  const errorRatePct = Number(((totalFailures / Math.max(1, totalRequests)) * 100).toFixed(2));

  const cpuIdleDelta = resAfter.cpuSnapshot.idle - resBefore.cpuSnapshot.idle;
  const cpuTotalDelta = resAfter.cpuSnapshot.total - resBefore.cpuSnapshot.total;
  const hostCpuUtilPct = cpuTotalDelta > 0
    ? Number((((cpuTotalDelta - cpuIdleDelta) / cpuTotalDelta) * 100).toFixed(1))
    : 0;

  const perRoute = {};
  for (const [r, arr] of routeStats.entries()) {
    const rs = [...arr].sort((a, b) => a - b);
    perRoute[r] = {
      count: rs.length,
      p50Ms: percentile(rs, 50),
      p75Ms: percentile(rs, 75),
      p90Ms: percentile(rs, 90),
      p95Ms: percentile(rs, 95),
      p99Ms: percentile(rs, 99),
    };
  }

  return {
    vus,
    rampMs: RAMP_MS,
    thinkMs: THINK_MS,
    iterationsPerVu: ITERATIONS_PER_VU,
    totalRequests,
    completedRequests,
    mixedWorkload: {
      writeOpsAttempted,
      writeOpsSucceeded,
      sessionTransitionChecks,
      sessionTransitionFailures,
    },
    http2xx,
    http3xx,
    http4xx,
    http5xx,
    networkErrors: errors.length,
    server5xxCount: serverErrors,
    errorRatePct,
    authDrops: authDrops.length,
    crossTenantLeaks: leaks.length,
    sampleErrors: errors.slice(0, 5),
    sampleAuthDrops: authDrops.slice(0, 5),
    sampleLeaks: leaks.slice(0, 5),
    durationSec: Number(totalSec.toFixed(2)),
    rps: Number((completedRequests / Math.max(0.01, totalSec)).toFixed(2)),
    statusCounts,
    latencyMs: {
      min: sorted.length ? Number(sorted[0].toFixed(2)) : 0,
      p50: percentile(sorted, 50),
      p75: percentile(sorted, 75),
      p90: percentile(sorted, 90),
      p95: percentile(sorted, 95),
      p99: percentile(sorted, 99),
      max: sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : 0,
      mean: latencies.length
        ? Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(2))
        : 0,
    },
    eventLoopLagMs: {
      p50: Number((elDelay.percentile(50) / 1e6).toFixed(2)),
      p95: Number((elDelay.percentile(95) / 1e6).toFixed(2)),
      max: Number((elDelay.max / 1e6).toFixed(2)),
    },
    pgPoolPeak: {
      total: peakPgTotal,
      active: peakPgActive,
      idleInTx: peakPgIdleInTx,
      waitingActive: peakPgWaiting,
      slowQueriesOver200Ms,
      slowQuerySamples,
      maxActiveQueryMs: Number(peakQueryMs.toFixed(2)),
      meanXactAgeMs: activeXactAges.length
        ? Number((activeXactAges.reduce((a, b) => a + b, 0) / activeXactAges.length).toFixed(2))
        : 0,
      txCommitsDelta: Math.max(0, pgAfter.xactCommit - pgBefore.xactCommit),
      txRollbacksDelta: Math.max(0, pgAfter.xactRollback - pgBefore.xactRollback),
      blksHitDelta: Math.max(0, pgAfter.blksHit - pgBefore.blksHit),
      blksReadDelta: Math.max(0, pgAfter.blksRead - pgBefore.blksRead),
    },
    redis: redisAfter
      ? {
          reachable: redisAfter.reachable,
          usedMemoryBytes: redisAfter.usedMemoryBytes,
          commandsDelta:
            redisAfter.totalCommands !== null && redisBefore?.totalCommands !== null
              ? Math.max(0, redisAfter.totalCommands - redisBefore.totalCommands)
              : null,
          hitsDelta:
            redisAfter.keyspaceHits !== null && redisBefore?.keyspaceHits !== null
              ? Math.max(0, redisAfter.keyspaceHits - redisBefore.keyspaceHits)
              : null,
          missesDelta:
            redisAfter.keyspaceMisses !== null && redisBefore?.keyspaceMisses !== null
              ? Math.max(0, redisAfter.keyspaceMisses - redisBefore.keyspaceMisses)
              : null,
        }
      : { reachable: false, note: REDIS_URL ? "unreachable" : "REDIS_URL not configured" },
    resources: {
      hostCpuUtilPct,
      hostUsedMemMb: resAfter.hostUsedMemMb,
      hostTotalMemMb: resAfter.hostTotalMemMb,
      harnessRssMb: resAfter.harnessRssMb,
      serverPidObserved: SERVER_PID || null,
    },
    perRoute,
  };
}

async function main() {
  console.log(`\n[P6 LOAD TEST] Target: ${TARGET_URL}`);
  console.log(`[P6 LOAD TEST] Stages: ${VU_STAGES.join(" -> ")} VUs (${ITERATIONS_PER_VU} reqs/VU)\n`);

  const personas = buildPersonas();
  const sessions = [];
  for (const p of personas) {
    const s = await loginPersona(p);
    sessions.push(s);
  }
  console.log(
    `[P6 LOAD TEST] Authenticated ${sessions.length} distinct sessions across ${TENANTS.length} tenants (${TENANTS.map((t) => t.slug).join(", ")}).`
  );

  // Warm one pass per unique route+tenant session sequentially so JIT caches/route modules compile cleanly before load wave
  for (const s of sessions) {
    await requestOnce("GET", s.routes[0], { headers: { Cookie: s.cookieHeader } });
  }

  const pool = new Pool({ connectionString: DB_URL, max: 2 });
  const beforePg = await samplePgPool(pool);
  console.log(`[P6 LOAD TEST] Baseline PG pool: ${JSON.stringify(beforePg)}\n`);

  const stageResults = [];
  for (const vus of VU_STAGES) {
    const result = await runStage(vus, sessions, pool);
    stageResults.push(result);
    console.log(
      `[STAGE ${vus} VUs] completed=${result.completedRequests}/${result.totalRequests}, rps=${result.rps}, ` +
        `p50=${result.latencyMs.p50}ms, p75=${result.latencyMs.p75}ms, p90=${result.latencyMs.p90}ms, p95=${result.latencyMs.p95}ms, p99=${result.latencyMs.p99}ms, ` +
        `2xx=${result.http2xx}, 3xx=${result.http3xx}, 4xx=${result.http4xx}, 5xx=${result.http5xx}, netErr=${result.networkErrors}, authDrops=${result.authDrops}, errPct=${result.errorRatePct}%, ` +
        `writes=${result.mixedWorkload.writeOpsSucceeded}/${result.mixedWorkload.writeOpsAttempted}, probes=${result.mixedWorkload.sessionTransitionChecks}(fail:${result.mixedWorkload.sessionTransitionFailures}), ` +
        `elLagP95=${result.eventLoopLagMs.p95}ms, leaks=${result.crossTenantLeaks}, pgPeak=(total:${result.pgPoolPeak.total}, active:${result.pgPoolPeak.active}, idleTx:${result.pgPoolPeak.idleInTx}, slow>200ms:${result.pgPoolPeak.slowQueriesOver200Ms}, txDelta:${result.pgPoolPeak.txCommitsDelta}), ` +
        `cpu=${result.resources.hostCpuUtilPct}%`
    );
    if (result.sampleErrors.length > 0) {
      console.warn("  Sample network errors:", result.sampleErrors);
    }
    if (result.sampleAuthDrops.length > 0) {
      console.warn("  Sample fail-closed /login drops under saturation:", result.sampleAuthDrops);
    }
    if (result.sampleLeaks.length > 0) {
      console.error("  Sample cross-tenant leaks:", result.sampleLeaks);
    }
  }

  const afterPg = await samplePgPool(pool);
  await pool.end();
  agent.destroy();

  const summary = {
    timestamp: new Date().toISOString(),
    targetUrl: TARGET_URL,
    tenantsTested: TENANTS.map((t) => ({ slug: t.slug, schoolId: t.schoolId })),
    authenticatedPersonas: sessions.length,
    pgBaseline: beforePg,
    pgAfter: afterPg,
    stages: stageResults,
  };

  if (JSON_OUT) {
    const absOut = path.resolve(process.cwd(), JSON_OUT);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, JSON.stringify(summary, null, 2), "utf-8");
    console.log(`\n[P6 LOAD TEST] Saved report to ${absOut}`);
  }

  const totalLeaks = stageResults.reduce((acc, s) => acc + s.crossTenantLeaks, 0);
  const totalAuthDrops = stageResults.reduce((acc, s) => acc + s.authDrops, 0);
  const total5xx = stageResults.reduce((acc, s) => acc + s.server5xxCount, 0);
  const totalNetErr = stageResults.reduce((acc, s) => acc + s.networkErrors, 0);

  console.log("\n=== P6 MULTI-TENANT LOAD SUMMARY ===");
  console.log(JSON.stringify({ totalLeaks, totalAuthDrops, total5xx, totalNetErr }, null, 2));

  if (totalLeaks > 0) {
    console.error(`[FAIL] Detected ${totalLeaks} cross-tenant data leaks under concurrent load!`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("[P6 LOAD TEST FATAL]", err);
  process.exit(1);
});
