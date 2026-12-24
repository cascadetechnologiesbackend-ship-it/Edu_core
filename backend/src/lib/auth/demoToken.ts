import crypto from "crypto";

function getDemoSigningSecret(): string {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "CRITICAL: AUTH_SECRET is missing in production. Refusing to sign demo launch tokens with fallback key.",
    );
  }
  return "dev-only-schoolmitra-demo-token-secret-32b";
}

export interface DemoLaunchPayload {
  userId: string;
  schoolId: string;
  email: string;
  exp: number;
}

export function signDemoLaunchToken(
  userId: string,
  schoolId: string,
  email: string,
  ttlMs = 60_000,
): string {
  const payload: DemoLaunchPayload = {
    userId,
    schoolId,
    email: email.trim().toLowerCase(),
    exp: Date.now() + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getDemoSigningSecret())
    .update(payloadB64)
    .digest("hex");
  return `${payloadB64}.${sig}`;
}

export function verifyDemoLaunchToken(token: string): DemoLaunchPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payloadB64, sigHex] = parts;
    if (!payloadB64 || !sigHex) return null;

    const expectedSig = crypto
      .createHmac("sha256", getDemoSigningSecret())
      .update(payloadB64)
      .digest("hex");

    const sigBuf = Buffer.from(sigHex, "hex");
    const expectedBuf = Buffer.from(expectedSig, "hex");
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

    const payload = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    ) as DemoLaunchPayload;

    if (!payload.userId || !payload.schoolId || !payload.email || !payload.exp) {
      return null;
    }
    if (Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
