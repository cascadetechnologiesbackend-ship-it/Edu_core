import fs from "node:fs";
import path from "node:path";

/**
 * Pure RFC-friendly .env parser:
 * - Strips UTF-8 BOM and Windows CRLF (\r\n)
 * - Supports optional `export ` prefix
 * - Splits strictly on first `=` (preserves Base64 `=`/`==` padding & JSON values)
 * - Strips matching outer single/double quotes (preserves `#` inside quotes)
 * - Skips blank lines and full-line comments
 */
export function parseEnvContent(rawText) {
  const result = {};
  if (!rawText) return result;

  const normalized = rawText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  for (const rawLine of normalized.split("\n")) {
    let line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("export ")) {
      line = line.slice(7).trim();
    }
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;

    const key = line.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      // Strip inline comment only when unquoted and preceded by whitespace
      const hashIdx = value.search(/\s+#/);
      if (hashIdx !== -1) {
        value = value.slice(0, hashIdx).trim();
      }
    }

    result[key] = value;
  }

  return result;
}

/**
 * Loads env files with strict precedence:
 *   explicit process.env  >  backend/.env  >  root ../../.env
 * Returns a new merged env object without mutating secrets in logs.
 */
export function loadDevEnv(backendDir, baseEnv = process.env) {
  const merged = { ...baseEnv };
  const explicitKeys = new Set(Object.keys(baseEnv).filter((k) => baseEnv[k] !== undefined));

  const rootEnvPath = path.resolve(backendDir, "..", ".env");
  const backendEnvPath = path.resolve(backendDir, ".env");

  const sourcesLoaded = [];

  for (const envPath of [rootEnvPath, backendEnvPath]) {
    if (!fs.existsSync(envPath)) continue;
    const parsed = parseEnvContent(fs.readFileSync(envPath, "utf8"));
    for (const [key, val] of Object.entries(parsed)) {
      if (!explicitKeys.has(key)) {
        merged[key] = val;
      }
    }
    sourcesLoaded.push(path.basename(path.dirname(envPath)) === "backend" ? "backend/.env" : "root .env");
  }

  return {
    env: merged,
    sourcesLoaded,
    hasEncryptionKey: Boolean(merged.ENCRYPTION_KEY && merged.ENCRYPTION_KEY.length > 0),
  };
}
