#!/usr/bin/env node
/**
 * Zero-dependency Offline Pre-Flight Staging Env Validator.
 * Prints ONLY variable names and PASS/FAIL — never logs secret values.
 *
 * Usage:
 *   node scripts/check-staging-env.mjs \
 *     --backend /etc/schoolmitra/backend.env \
 *     --frontend /etc/schoolmitra/frontend.env
 */

import fs from "node:fs";

function parseArgs(argv) {
  const args = { help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a.startsWith("--backend=")) args.backend = a.slice("--backend=".length);
    else if (a === "--backend") args.backend = argv[++i];
    else if (a.startsWith("--frontend=")) args.frontend = a.slice("--frontend=".length);
    else if (a === "--frontend") args.frontend = argv[++i];
  }
  return args;
}

function parseEnvFile(filePath) {
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const stripped = t.startsWith("export ") ? t.slice(7).trim() : t;
    const eq = stripped.indexOf("=");
    if (eq <= 0) continue;
    const key = stripped.slice(0, eq).trim();
    let val = stripped.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(`SchoolMitra Staging Env Pre-Flight Validator (zero secrets printed)

Flags:
  --backend <path>   Path to backend .env file
  --frontend <path>  Path to frontend .env file
  --help, -h         Show this help message`);
  process.exit(0);
}

if (!args.backend || !args.frontend) {
  console.error("Error: --backend and --frontend paths are required. Run with --help for usage.");
  process.exit(1);
}

const be = parseEnvFile(args.backend);
const fe = parseEnvFile(args.frontend);
const checks = [];

function check(label, ok, reason = "OK") {
  checks.push({ label, status: ok ? "PASS" : "FAIL", reason: ok ? "OK" : reason });
}

const DEMO_ENC_KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

// Core / Isolation
check("Backend NODE_ENV=production", be.NODE_ENV === "production", "Must be 'production'");
check("Frontend NODE_ENV=production", fe.NODE_ENV === "production", "Must be 'production'");
check("Backend DATABASE_URL set", Boolean(be.DATABASE_URL), "Missing");
check("Backend omits MIGRATION_DATABASE_URL", !be.MIGRATION_DATABASE_URL, "Keep migration URL out of runtime pods");
check(
  "Backend Redis/Valkey configured",
  Boolean(be.VALKEY_URL || be.REDIS_URL || (be.VALKEY_HOST && be.VALKEY_PORT) || (be.REDIS_HOST && be.REDIS_PORT)),
  "Set VALKEY_URL or REDIS_URL",
);
check("AUTH_SECRET length >= 32 (backend)", (be.AUTH_SECRET || "").length >= 32, "Too short or missing");
check("AUTH_SECRET matches frontend & backend", Boolean(be.AUTH_SECRET) && be.AUTH_SECRET === fe.AUTH_SECRET, "Mismatch or missing");

// Encryption
const encKeyOk =
  (/^[0-9a-fA-F]{64}$/.test(be.ENCRYPTION_KEY || "") && be.ENCRYPTION_KEY.toLowerCase() !== DEMO_ENC_KEY) ||
  Boolean(be.ENCRYPTION_KEYRING);
check("Backend ENCRYPTION_KEY / KEYRING valid & non-demo", encKeyOk, "Must be 64 hex chars (non-demo) or ENCRYPTION_KEYRING");

// URLs / CORS / Proxy
const hasLocalhost = (v) => /localhost|127\.0\.0\.1/i.test(v || "");
check("Backend NEXT_PUBLIC_APP_URL non-localhost", Boolean(be.NEXT_PUBLIC_APP_URL) && !hasLocalhost(be.NEXT_PUBLIC_APP_URL), "Missing or points to localhost");
check("Backend CORS_ORIGIN non-localhost", Boolean(be.CORS_ORIGIN) && !hasLocalhost(be.CORS_ORIGIN), "Missing or points to localhost");
check("Backend TRUST_PROXY_HOPS set", be.TRUST_PROXY_HOPS !== undefined && be.TRUST_PROXY_HOPS !== "", "Set to 1 (Nginx) or 2 (Cloudflare+Nginx)");
check("Frontend BACKEND_INTERNAL_URL set", Boolean(fe.BACKEND_INTERNAL_URL), "Missing");
check("Frontend NEXT_PUBLIC_API_URL non-localhost", Boolean(fe.NEXT_PUBLIC_API_URL) && !hasLocalhost(fe.NEXT_PUBLIC_API_URL), "Missing or points to localhost");
check("Frontend NEXT_PUBLIC_APP_URL non-localhost", Boolean(fe.NEXT_PUBLIC_APP_URL) && !hasLocalhost(fe.NEXT_PUBLIC_APP_URL), "Missing or points to localhost");

// Frontend secret isolation
const forbiddenFeKeys = [
  "DATABASE_URL",
  "MIGRATION_DATABASE_URL",
  "REDIS_URL",
  "VALKEY_URL",
  "ENCRYPTION_KEY",
  "ENCRYPTION_KEYRING",
  "AWS_SECRET_ACCESS_KEY",
  "S3_SECRET_ACCESS_KEY",
  "PQC_ED25519_PRIVATE_KEY_PEM",
  "PQC_MLDSA65_SECRET_KEY_B64",
  "PQC_X25519_PRIVATE_KEY_PEM",
  "PQC_MLKEM768_SECRET_KEY_B64",
];
const leakedFe = forbiddenFeKeys.filter((k) => Boolean(fe[k]));
check("Frontend free of backend secrets", leakedFe.length === 0, `Remove from frontend env: ${leakedFe.join(", ")}`);

// S3 Storage
const hasBucket = Boolean(be.S3_BUCKET || be.S3_BUCKET_DOCUMENTS || be.AWS_S3_BUCKET_NAME);
const hasS3Creds = Boolean((be.AWS_ACCESS_KEY_ID || be.S3_ACCESS_KEY_ID) && (be.AWS_SECRET_ACCESS_KEY || be.S3_SECRET_ACCESS_KEY));
check("Backend S3 bucket configured", hasBucket, "Missing S3_BUCKET / AWS_S3_BUCKET_NAME");
check("Backend S3 credentials set", hasS3Creds, "Missing AWS/S3 access key pair (or use IAM instance role)");

// PQC Object Encryption (Pass 2 check)
if (be.PQC_OBJECT_ENCRYPTION_ENABLED === "true") {
  const kemOk = Boolean(
    be.PQC_X25519_PUBLIC_KEY_B64 &&
      be.PQC_MLKEM768_PUBLIC_KEY_B64 &&
      be.PQC_X25519_PRIVATE_KEY_PEM &&
      be.PQC_MLKEM768_SECRET_KEY_B64,
  );
  check("Pass 2 PQC KEM keys all present", kemOk, "Set X25519 + ML-KEM-768 public & private keys");
}

// PQC Hybrid Signing (optional unless enforced)
const sigKeysPresent = [
  be.PQC_ED25519_PUBLIC_KEY_PEM,
  be.PQC_ED25519_PRIVATE_KEY_PEM,
  be.PQC_MLDSA65_PUBLIC_KEY_B64,
  be.PQC_MLDSA65_SECRET_KEY_B64,
].filter(Boolean).length;
if (sigKeysPresent > 0 || be.PQC_ENFORCE_SIGNING === "true") {
  check("PQC hybrid signing keypair complete (4/4)", sigKeysPresent === 4, `Found ${sigKeysPresent}/4 keys`);
}

console.log("\n=== SchoolMitra Staging Env Pre-Flight ===");
console.table(checks);
const failed = checks.filter((c) => c.status === "FAIL");
if (failed.length > 0) {
  console.error(`\nFAILED: ${failed.length} check(s) failed. Fix before starting staging processes.`);
  process.exit(1);
}
console.log("\nPASSED: All staging env checks green.");
