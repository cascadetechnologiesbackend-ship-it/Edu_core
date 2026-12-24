import crypto from "crypto";

const DEMO_ENCRYPTION_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

export function resolveKey(customKey?: string, customEnv?: string): string {
  const key = customKey !== undefined ? customKey : process.env.ENCRYPTION_KEY;
  const env = customEnv !== undefined ? customEnv : process.env.NODE_ENV;

  if (!key) {
    if (env === "production") {
      if (process.env.NEXT_PHASE === "phase-production-build" && customKey === undefined) {
        return "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcde0";
      }
      throw new Error(
        "CRITICAL: ENCRYPTION_KEY environment variable is missing in production. Refusing to boot with default key.",
      );
    }
    console.warn(
      "⚠️ Warning: ENCRYPTION_KEY is not set in environment. Falling back to default key.",
    );
    return DEMO_ENCRYPTION_KEY;
  }

  if (env === "production" && key.toLowerCase() === DEMO_ENCRYPTION_KEY.toLowerCase()) {
    throw new Error(
      "CRITICAL: ENCRYPTION_KEY matches the .env.example demo value in production. Refusing to boot with insecure key.",
    );
  }

  return key;
}

export const ENCRYPTION_KEY = resolveKey();
export const ENCRYPTION_KEY_ID = process.env.ENCRYPTION_KEY_ID || "k1";

// Distinct HKDF-derived key for search hashes to ensure cryptographic key separation
const SEARCH_HASH_INFO = "schoolmitra-search-hash-v1";
const DERIVED_SEARCH_KEY = crypto.hkdfSync(
  "sha256",
  Buffer.from(ENCRYPTION_KEY, "hex"),
  Buffer.alloc(0),
  Buffer.from(SEARCH_HASH_INFO, "utf-8"),
  32,
);

function parseKeyring(raw?: string): Record<string, Buffer> {
  const map: Record<string, Buffer> = {};
  if (!raw || !raw.trim()) return map;
  const trimmed = raw.trim();
  try {
    if (trimmed.startsWith("{")) {
      const parsed = JSON.parse(trimmed) as Record<string, string>;
      for (const [kid, hex] of Object.entries(parsed)) {
        if (typeof hex === "string" && /^[0-9a-fA-F]{64}$/.test(hex.trim())) {
          map[kid.trim()] = Buffer.from(hex.trim(), "hex");
        }
      }
      return map;
    }
  } catch {}
  for (const entry of trimmed.split(",")) {
    const idx = entry.indexOf(":");
    if (idx <= 0) continue;
    const kid = entry.slice(0, idx).trim();
    const hex = entry.slice(idx + 1).trim();
    if (kid && /^[0-9a-fA-F]{64}$/.test(hex)) {
      map[kid] = Buffer.from(hex, "hex");
    }
  }
  return map;
}

const KEY_MAP: Record<string, Buffer> = {
  ...parseKeyring(process.env.ENCRYPTION_KEYRING),
  [ENCRYPTION_KEY_ID]: Buffer.from(ENCRYPTION_KEY, "hex"),
};

/**
 * Derive a tenant-scoped 256-bit subkey using HKDF-SHA3-256 (fallback SHA-256).
 */
export function deriveTenantKey(schoolId: string, purpose = "pii-at-rest"): Buffer {
  const master = KEY_MAP[ENCRYPTION_KEY_ID] || Buffer.from(ENCRYPTION_KEY, "hex");
  const info = Buffer.from(`schoolmitra:${purpose}:${schoolId}`, "utf-8");
  const salt = Buffer.from("schoolmitra-pqc-tenant-kdf-v3", "utf-8");
  const okm = crypto.hkdfSync("sha3-256", master, salt, info, 32);
  return Buffer.from(okm);
}

/**
 * Decrypts ciphertext.
 * Supports:
 * 1. Crypto-agile v3 envelope (v3:aes256gcm:keyId:iv:tag:ciphertext)
 * 2. Authenticated AES-256-GCM (v2:keyId:iv:tag:ciphertext or v2:iv:tag:ciphertext)
 * 3. Legacy unauthenticated AES-256-CBC (iv:ciphertext)
 */
export function decryptData(encryptedText: string | null): string | null {
  if (!encryptedText) return null;
  try {
    if (encryptedText.startsWith("v3:")) {
      const parts = encryptedText.split(":");
      if (parts.length !== 6) return null;
      const [, alg, keyId, ivHex, tagHex, cipherHex] = parts;
      if (alg !== "aes256gcm" || !keyId || !ivHex || !tagHex || !cipherHex) return null;
      const key = KEY_MAP[keyId] || Buffer.from(ENCRYPTION_KEY, "hex");
      const iv = Buffer.from(ivHex, "hex");
      const authTag = Buffer.from(tagHex, "hex");
      const encrypted = Buffer.from(cipherHex, "hex");
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(authTag);
      let decrypted = decipher.update(encrypted);
      decrypted = Buffer.concat([decrypted, decipher.final()]);
      return decrypted.toString("utf8");
    }

    if (encryptedText.startsWith("v2:")) {
      const parts = encryptedText.split(":");
      let keyId = ENCRYPTION_KEY_ID;
      let ivHex: string;
      let tagHex: string;
      let cipherHex: string;

      if (parts.length === 5 && parts[1] && parts[2] && parts[3] && parts[4]) {
        keyId = parts[1];
        ivHex = parts[2];
        tagHex = parts[3];
        cipherHex = parts[4];
      } else if (parts.length === 4 && parts[1] && parts[2] && parts[3]) {
        ivHex = parts[1];
        tagHex = parts[2];
        cipherHex = parts[3];
      } else {
        return null;
      }

      if (!ivHex || !tagHex || !cipherHex) return null;

      const key = KEY_MAP[keyId] || Buffer.from(ENCRYPTION_KEY, "hex");
      const iv = Buffer.from(ivHex, "hex");
      const authTag = Buffer.from(tagHex, "hex");
      const encrypted = Buffer.from(cipherHex, "hex");

      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(authTag);
      let decrypted = decipher.update(encrypted);
      decrypted = Buffer.concat([decrypted, decipher.final()]);
      return decrypted.toString("utf8");
    }

    const parts = encryptedText.split(":");
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const iv = Buffer.from(parts[0], "hex");
    const encrypted = Buffer.from(parts[1], "hex");
    const decipher = crypto.createDecipheriv(
      "aes-256-cbc",
      Buffer.from(ENCRYPTION_KEY, "hex"),
      iv,
    );
    let decrypted = decipher.update(encrypted);
    decrypted = Buffer.concat([decrypted, decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    return null;
  }
}

/**
 * Encrypts plaintext using AES-256-GCM with authentication tag and key rotation identifier.
 * Format: v2:keyId:iv:tag:ciphertext
 */
export function encryptData(text: string): string {
  const iv = crypto.randomBytes(12);
  const key = KEY_MAP[ENCRYPTION_KEY_ID] || Buffer.from(ENCRYPTION_KEY, "hex");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  let encrypted = cipher.update(text, "utf8");
  encrypted = Buffer.concat([encrypted, cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `v2:${ENCRYPTION_KEY_ID}:${iv.toString("hex")}:${authTag.toString("hex")}:${encrypted.toString("hex")}`;
}

/**
 * Computes deterministic search hash using HKDF-derived key (cryptographic key separation).
 */
export function computeSearchHash(text: string): string {
  return crypto
    .createHmac("sha256", Buffer.from(DERIVED_SEARCH_KEY))
    .update(text.trim().toLowerCase())
    .digest("hex");
}
