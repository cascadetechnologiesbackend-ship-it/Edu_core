import crypto from "crypto";

export interface ImpersonationPayload {
  superAdminId: string;
  superAdminEmail: string;
  schoolId: string;
  schoolName: string;
  role: "SCHOOL_ADMIN";
  exp: number; // Unix timestamp (ms)
}

function getSecret(): string {
  const secret = process.env.IMPERSONATION_SECRET || process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production" && !process.env.CI && process.env.NEXT_PHASE !== "phase-production-build") {
      throw new Error(
        "FATAL: IMPERSONATION_SECRET (or AUTH_SECRET) is required for impersonation token signing in production.",
      );
    }
    return "local-schoolmitra-impersonation-signing-secret-key-32b";
  }
  return secret;
}

/**
 * Signs an impersonation payload with HMAC-SHA256 to ensure authenticity.
 */
export function signImpersonationToken(
  payload: Omit<ImpersonationPayload, "exp">,
  ttlMinutes = 60,
): string {
  const fullPayload: ImpersonationPayload = {
    ...payload,
    exp: Date.now() + ttlMinutes * 60 * 1000,
  };

  const payloadStr = Buffer.from(JSON.stringify(fullPayload)).toString("base64url");
  const hmac = crypto
    .createHmac("sha256", getSecret())
    .update(payloadStr)
    .digest("base64url");

  return `${payloadStr}.${hmac}`;
}

/**
 * Cryptographically verifies an impersonation token.
 * Returns the payload if valid and not expired, null otherwise.
 */
export function verifyImpersonationToken(token?: string | null): ImpersonationPayload | null {
  if (!token) return null;

  try {
    const parts = token.split(".");
    if (parts.length !== 2) return null;

    const [payloadStr, signature] = parts;
    const expectedSignature = crypto
      .createHmac("sha256", getSecret())
      .update(payloadStr!)
      .digest("base64url");

    // Timing-safe comparison to prevent timing attacks
    const sigBuf = Buffer.from(signature!);
    const expBuf = Buffer.from(expectedSignature);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const payload: ImpersonationPayload = JSON.parse(
      Buffer.from(payloadStr!, "base64url").toString("utf8"),
    );

    if (
      !payload ||
      typeof payload !== "object" ||
      typeof payload.superAdminId !== "string" ||
      payload.superAdminId.length === 0 ||
      typeof payload.schoolId !== "string" ||
      payload.schoolId.length === 0 ||
      payload.role !== "SCHOOL_ADMIN" ||
      typeof payload.exp !== "number" ||
      !Number.isFinite(payload.exp)
    ) {
      return null;
    }

    // Expiration check
    if (Date.now() > payload.exp) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}
