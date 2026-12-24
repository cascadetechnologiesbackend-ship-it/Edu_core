export function getJwtSecret(): Uint8Array {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  const isProd =
    process.env.NODE_ENV === "production" &&
    process.env.NEXT_PHASE !== "phase-production-build";
  if (!secret) {
    if (isProd) {
      throw new Error(
        "FATAL: AUTH_SECRET (or NEXTAUTH_SECRET) is required for session signing in production. Refusing to run with insecure fallback.",
      );
    }
    return new TextEncoder().encode(
      "schoolmitra-erp-auth-secret-fallback-key-min-64-characters-long-key!!",
    );
  }
  const encoded = new TextEncoder().encode(secret);
  if (isProd && encoded.byteLength < 32) {
    throw new Error(
      "FATAL: AUTH_SECRET must be at least 32 bytes (256 bits; 64+ bytes recommended for HS512) in production.",
    );
  }
  return encoded;
}
