#!/usr/bin/env node
/**
 * Zero-dependency Staging Smoke Test Suite (Pass 1 & Pass 2 PQC).
 *
 * Usage:
 *   node scripts/staging-smoke-test.mjs \
 *     --frontend-url https://staging.example.edu \
 *     --backend-url https://api-staging.example.edu \
 *     --pass=1
 *
 * Optional env vars (never hardcode secrets):
 *   STAGING_TEST_EMAIL      - test user email for HS512 login & Edge parity checks
 *   STAGING_TEST_PASSWORD   - test user password
 *   STAGING_TEST_STUDENT_ID - student UUID for Annexure-1 receipt header check
 *   STAGING_PQC_FILE_KEY    - optional encrypted S3 key for Pass 2 /api/files check
 */

function parseArgs(argv) {
  const args = { pass: "1", help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a.startsWith("--frontend-url=")) args.frontendUrl = a.slice("--frontend-url=".length);
    else if (a === "--frontend-url") args.frontendUrl = argv[++i];
    else if (a.startsWith("--backend-url=")) args.backendUrl = a.slice("--backend-url=".length);
    else if (a === "--backend-url") args.backendUrl = argv[++i];
    else if (a.startsWith("--pass=")) args.pass = a.slice("--pass=".length);
    else if (a === "--pass") args.pass = argv[++i];
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(`SchoolMitra Staging Smoke Test Suite (zero dependencies)

Flags:
  --frontend-url <url>   Required. Frontend origin (e.g. https://staging.example.edu)
  --backend-url <url>    Required. Backend API origin (e.g. https://api-staging.example.edu)
  --pass <1|2>           Optional. 1 = baseline runtime (default), 2 = PQC object encryption checks
  --help, -h             Show this help message

Optional Environment Variables:
  STAGING_TEST_EMAIL, STAGING_TEST_PASSWORD, STAGING_TEST_STUDENT_ID, STAGING_PQC_FILE_KEY`);
  process.exit(0);
}

if (!args.frontendUrl || !args.backendUrl) {
  console.error("Error: --frontend-url and --backend-url are required. Run with --help for usage.");
  process.exit(1);
}

const FE = args.frontendUrl.replace(/\/+$/, "");
const BE = args.backendUrl.replace(/\/+$/, "");
const PASS = String(args.pass) === "2" ? 2 : 1;
const results = [];

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, status: "PASS", detail: detail || "OK" });
  } catch (err) {
    results.push({
      name,
      status: "FAIL",
      detail: err instanceof Error ? err.message : String(err),
    });
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function extractCookieHeader(res) {
  const list = typeof res.headers.getSetCookie === "function"
    ? res.headers.getSetCookie()
    : (res.headers.get("set-cookie") ? [res.headers.get("set-cookie")] : []);
  return list.map((c) => c.split(";")[0]).filter(Boolean).join("; ");
}

async function run() {
  // 1. Health check (DB + Redis)
  await check("GET /api/health (DB + Redis)", async () => {
    const res = await fetch(`${BE}/api/health`);
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const body = await res.json();
    assert(body && body.status !== "error", `Unhealthy payload: ${JSON.stringify(body)}`);
    return `HTTP 200 (${body.status || "ok"})`;
  });

  // 2. PQC Manifest (configured, zero secret leakage)
  await check("GET /api/security/pqc-manifest (no secrets)", async () => {
    const res = await fetch(`${BE}/api/security/pqc-manifest`);
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const text = await res.text();
    assert(!/privateKey|private_key|AUTH_SECRET|ENCRYPTION_KEY/i.test(text), "Secret field leaked in manifest");
    const json = JSON.parse(text);
    return `HTTP 200 (keys redacted OK, configured=${String(json.configured ?? json.enabled ?? "unknown")})`;
  });

  // 3. External x-middleware-subrequest bypass probe
  await check("x-middleware-subrequest probe on /dashboard", async () => {
    const res = await fetch(`${FE}/dashboard`, {
      redirect: "manual",
      headers: {
        "x-middleware-subrequest": "middleware:middleware:middleware:middleware:middleware",
      },
    });
    assert([307, 308, 302, 401, 403].includes(res.status), `Expected redirect/deny, got ${res.status}`);
    return `Blocked with HTTP ${res.status}`;
  });

  // 4. Unauthenticated Annexure-1 receipt blocked
  const testStudentId = process.env.STAGING_TEST_STUDENT_ID || "00000000-0000-0000-0000-000000000000";
  await check("Unauth GET /api/students/:id/annexure-1-pdf denied", async () => {
    const res = await fetch(`${BE}/api/students/${testStudentId}/annexure-1-pdf`, { redirect: "manual" });
    assert([401, 403].includes(res.status), `Expected 401/403, got ${res.status}`);
    return `Denied with HTTP ${res.status}`;
  });

  // 5. Non-enumerating forgot-password OTP check
  await check("Non-enumerating forgot-password OTP request", async () => {
    const res = await fetch(`${BE}/api/auth/forgot-password/request-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mobile: "9000000001" }),
    });
    assert(res.status === 200, `Expected 200, got ${res.status}`);
    const body = await res.text();
    assert(!/\b\d{6}\b/.test(body), "Plaintext 6-digit OTP leaked in response body");
    return "HTTP 200 generic non-enumerating response";
  });

  // 6. Optional authenticated HS512 login & Edge <-> Fastify parity
  let cookieHeader = "";
  const testEmail = process.env.STAGING_TEST_EMAIL;
  const testPassword = process.env.STAGING_TEST_PASSWORD;
  if (testEmail && testPassword) {
    await check("HS512 login + cookie flags + Edge parity", async () => {
      const res = await fetch(`${BE}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: testEmail, password: testPassword }),
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const setCookies = typeof res.headers.getSetCookie === "function"
        ? res.headers.getSetCookie().join("; ")
        : (res.headers.get("set-cookie") || "");
      assert(/HttpOnly/i.test(setCookies), "Missing HttpOnly cookie flag");
      assert(/SameSite=/i.test(setCookies), "Missing SameSite cookie flag");
      if (BE.startsWith("https://")) {
        assert(/Secure/i.test(setCookies), "Missing Secure cookie flag on HTTPS");
      }
      cookieHeader = extractCookieHeader(res);
      assert(cookieHeader.length > 0, "No session cookie returned");

      const meRes = await fetch(`${BE}/api/auth/me`, { headers: { Cookie: cookieHeader } });
      assert(meRes.status === 200, `Backend /api/auth/me failed with ${meRes.status}`);

      const feRes = await fetch(`${FE}/admin/day-one`, {
        redirect: "manual",
        headers: { Cookie: cookieHeader },
      });
      assert([200, 307, 302].includes(feRes.status), `Unexpected FE status ${feRes.status}`);
      return `Login OK, /api/auth/me 200, FE /admin/day-one ${feRes.status}`;
    });
  } else {
    results.push({
      name: "HS512 login + cookie flags + Edge parity",
      status: "SKIP",
      detail: "Set STAGING_TEST_EMAIL & STAGING_TEST_PASSWORD to enable",
    });
  }

  // 7. Authenticated Annexure-1 security headers (if cookie + studentId provided)
  if (cookieHeader && process.env.STAGING_TEST_STUDENT_ID) {
    await check("Auth Annexure-1 receipt security headers", async () => {
      const res = await fetch(`${FE}/api/students/${process.env.STAGING_TEST_STUDENT_ID}/annexure-1-pdf`, {
        headers: { Cookie: cookieHeader },
      });
      assert(res.status === 200, `Expected 200, got ${res.status}`);
      const cc = res.headers.get("cache-control") || "";
      const xcto = res.headers.get("x-content-type-options") || "";
      assert(/no-store/i.test(cc), `Missing no-store Cache-Control: ${cc}`);
      assert(/nosniff/i.test(xcto), `Missing nosniff X-Content-Type-Options: ${xcto}`);
      return `HTTP 200 (Cache-Control=${cc}, XCTO=${xcto})`;
    });
  }

  // 8. Pass 2: PQC-encrypted file download check
  if (PASS === 2) {
    const fileKey = process.env.STAGING_PQC_FILE_KEY;
    if (cookieHeader && fileKey) {
      await check("Pass 2: PQC /api/files decrypted stream", async () => {
        const res = await fetch(`${BE}/api/files?key=${encodeURIComponent(fileKey)}`, {
          headers: { Cookie: cookieHeader },
        });
        assert(res.status === 200, `Expected 200, got ${res.status}`);
        const cc = res.headers.get("cache-control") || "";
        assert(/no-store/i.test(cc), `Missing no-store Cache-Control: ${cc}`);
        return `HTTP 200 decrypted stream (Cache-Control=${cc})`;
      });
    } else {
      results.push({
        name: "Pass 2: PQC /api/files decrypted stream",
        status: "SKIP",
        detail: "Provide STAGING_TEST_EMAIL/PASSWORD + STAGING_PQC_FILE_KEY",
      });
    }
  }

  console.log(`\n=== SchoolMitra Staging Smoke Test (Pass ${PASS}) ===`);
  console.table(results);
  const failed = results.filter((r) => r.status === "FAIL");
  if (failed.length > 0) {
    console.error(`\nFAILED: ${failed.length} gate(s) failed.`);
    process.exit(1);
  }
  console.log(`\nPASSED: All executed gates green.`);
}

run().catch((err) => {
  console.error("Smoke test crashed:", err);
  process.exit(1);
});
