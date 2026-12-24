import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const failures = [];

function checkFileContains(relPath, patterns) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) return;
  const content = fs.readFileSync(full, "utf8");
  for (const { re, reason } of patterns) {
    if (re.test(content)) {
      failures.push(`[${relPath}] ${reason}`);
    }
  }
}

// 1. Block Math.random() in auth/OTP/temp-password paths
for (const file of [
  "backend/src/lib/tempPassword.ts",
  "frontend/src/lib/tempPassword.ts",
  "backend/src/lib/admissions/admissionsService.ts",
]) {
  checkFileContains(file, [
    { re: /Math\.random\s*\(/, reason: "Insecure Math.random() detected in security path (use CSPRNG)." },
  ]);
}

// 2. Block bcrypt cost < 12 in known remediated paths
for (const file of [
  "backend/src/lib/importExportProcessor.ts",
  "backend/src/lib/transport/transportService.ts",
]) {
  checkFileContains(file, [
    { re: /bcrypt\.hash\([^,]+,\s*(?:[1-9]|10|11)\s*\)/, reason: "bcrypt cost factor < 12 detected." },
  ]);
}

// 3. Block hardcoded prod fallback secret in demoToken & studentExitService
checkFileContains("backend/src/lib/auth/demoToken.ts", [
  { re: /default-schoolmitra-auth-secret-key/, reason: "Hardcoded production fallback secret detected." },
]);
checkFileContains("backend/src/lib/studentExitService.ts", [
  { re: /schoolmitra-tc-verification-dev-secret-v1/, reason: "Hardcoded production fallback secret detected." },
]);

// 4. Verify CBOM exists and is CycloneDX 1.6
const cbomPath = path.join(ROOT, "docs", "security", "cbom.cdx.json");
if (!fs.existsSync(cbomPath)) {
  failures.push("[docs/security/cbom.cdx.json] Missing CBOM file. Run: pnpm run security:cbom");
} else {
  const cbom = JSON.parse(fs.readFileSync(cbomPath, "utf8"));
  if (cbom.bomFormat !== "CycloneDX" || cbom.specVersion !== "1.6") {
    failures.push("[docs/security/cbom.cdx.json] CBOM must be CycloneDX 1.6.");
  }
}

if (failures.length > 0) {
  console.error("❌ Crypto Policy Audit FAILED:");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

console.log("✅ Crypto Policy Audit PASSED (CSPRNG, bcrypt>=12, fail-closed secrets, CycloneDX 1.6 CBOM).");
