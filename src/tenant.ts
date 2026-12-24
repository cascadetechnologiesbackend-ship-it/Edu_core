import { sql } from "drizzle-orm";
import { db, type Db } from "./client";
import crypto from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

export type TenantTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface ActiveTenantTxStore {
  mode: "tenant" | "auth" | "platform";
  schoolId?: string;
  tx: TenantTransaction;
}

const activeTxStorage = new AsyncLocalStorage<ActiveTenantTxStore>();

export interface TenantCapability {
  schoolId: string;
  actorId: string;
  sessionId: string;
  expiresAt: number;
  token: string;
}

export class TenantSecurityService {
  public static getSigningSecret(): string {
    const hmacKey =
      process.env.DATABASE_TENANT_HMAC_KEY ||
      process.env.ENCRYPTION_KEY ||
      process.env.AUTH_SECRET;
    if (process.env.NODE_ENV === "production") {
      if (!hmacKey || hmacKey.length < 32) {
        throw new Error(
          "FATAL: DATABASE_TENANT_HMAC_KEY (or ENCRYPTION_KEY) must be configured and at least 32 characters in production.",
        );
      }
      return hmacKey;
    }

    return (
      hmacKey ||
      "default-dev-tenant-hmac-key-must-be-at-least-32-chars"
    );
  }

  private static getKeyringSecrets(): string[] {
    const list: string[] = [];
    const rawRing = process.env["DATABASE_TENANT_HMAC_KEYRING"];
    if (rawRing && rawRing.trim()) {
      for (const entry of rawRing.split(",")) {
        const idx = entry.indexOf(":");
        const val = idx > 0 ? entry.slice(idx + 1).trim() : entry.trim();
        if (val) list.push(val);
      }
    }
    const primary = this.getSigningSecret();
    if (!list.includes(primary)) list.unshift(primary);
    return list;
  }

  public static generateTenantCapability(
    schoolId: string,
    actorId: string,
    sessionId: string,
    ttlSeconds: number = 300,
    alg: "sha256" | "sha512" = "sha256",
  ): TenantCapability {
    const secret = this.getSigningSecret();
    const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
    // Canonical format strictly shared with PostgreSQL: school_id:actor_id:session_id:expires_at
    const message = `${schoolId}:${actorId}:${sessionId}:${expiresAt}`;
    const token = crypto
      .createHmac(alg, Buffer.from(secret, "utf8"))
      .update(Buffer.from(message, "utf8"))
      .digest("hex");

    return {
      schoolId,
      actorId,
      sessionId,
      expiresAt,
      token,
    };
  }

  public static verifyCapability(
    schoolId: string,
    actorId: string,
    sessionId: string,
    expiresAt: number,
    token: string,
  ): boolean {
    if (expiresAt < Math.floor(Date.now() / 1000)) {
      return false;
    }
    const message = `${schoolId}:${actorId}:${sessionId}:${expiresAt}`;
    const alg: "sha256" | "sha512" = token.length === 128 ? "sha512" : "sha256";
    for (const secret of this.getKeyringSecrets()) {
      const expected = crypto
        .createHmac(alg, Buffer.from(secret, "utf8"))
        .update(Buffer.from(message, "utf8"))
        .digest("hex");
      if (
        expected.length === token.length &&
        crypto.timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(token, "utf8"))
      ) {
        return true;
      }
    }
    return false;
  }
}

let isSecurityGateAvailable: boolean | null = null;

function shouldSkipTransactionAppRole(): boolean {
  return (
    process.env["DB_SKIP_SET_ROLE"] === "true" ||
    Boolean(process.env["npm_lifecycle_event"]?.includes("seed")) ||
    Boolean(process.env["npm_lifecycle_event"]?.includes("migrate")) ||
    Boolean(process.env["npm_lifecycle_event"]?.includes("reset"))
  );
}

/**
 * Executes a callback within a transactional tenant context.
 * Enforces transaction-local `role = 'schoolmitra_app'` (PgBouncer transaction-mode safe)
 * alongside `app.current_school_id` in a single round-trip, enforcing RLS policies.
 * Also invokes `security.set_verified_tenant_context` with cryptographic HMAC token when available.
 *
 * SECURITY: Uses set_config(..., true) — the third argument `true` makes all
 * settings LOCAL to the current transaction, preventing leakage across pooled
 * connections. Never call SET app.current_school_id outside a transaction.
 */
export async function withTenant<T>(
  schoolId: string,
  txCallback: (tx: TenantTransaction) => Promise<T>,
  options?: { actorId?: string; sessionId?: string },
): Promise<T> {
  // Reuse active transaction ONLY when scoped to the exact same schoolId
  // to eliminate nested pg.Pool self-deadlocks under high concurrency.
  const current = activeTxStorage.getStore();
  if (current?.mode === "tenant" && current.schoolId === schoolId) {
    return await txCallback(current.tx);
  }

  const actorId = options?.actorId || "system-actor";
  const sessionId = options?.sessionId || "default-session";
  const capability = TenantSecurityService.generateTenantCapability(schoolId, actorId, sessionId);
  const enforceAppRole = !shouldSkipTransactionAppRole();

  return await db.transaction(async (tx) => {
    if (typeof (tx as any)?.execute === "function") {
      if (enforceAppRole) {
        await (tx as any).execute(
          sql`SELECT set_config('role', 'schoolmitra_app', true), set_config('app.current_school_id', ${schoolId}, true)`,
        );
      } else {
        await (tx as any).execute(
          sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`,
        );
      }

      if (isSecurityGateAvailable === null) {
        try {
          await (tx as any).execute(sql`SAVEPOINT sp_check_sec_gate`);
          const checkRes = await (tx as any).execute(
            sql`SELECT to_regprocedure('security.set_verified_tenant_context(uuid,text,text,bigint,text)') as proc`,
          );
          await (tx as any).execute(sql`RELEASE SAVEPOINT sp_check_sec_gate`);
          const row = (checkRes as any).rows?.[0] || (checkRes as any)[0];
          isSecurityGateAvailable = row?.proc !== null && row?.proc !== undefined;
        } catch {
          await (tx as any).execute(sql`ROLLBACK TO SAVEPOINT sp_check_sec_gate`).catch(() => {});
          isSecurityGateAvailable = false;
        }
      }

      if (isSecurityGateAvailable) {
        try {
          await (tx as any).execute(sql`SAVEPOINT sp_set_sec_gate`);
          await (tx as any).execute(sql`SELECT security.set_verified_tenant_context(
            ${capability.schoolId}::uuid,
            ${capability.actorId},
            ${capability.sessionId},
            ${capability.expiresAt}::bigint,
            ${capability.token}
          )`);
          await (tx as any).execute(sql`RELEASE SAVEPOINT sp_set_sec_gate`);
        } catch {
          // Roll back savepoint so the outer transaction does not enter 25P02 aborted state;
          // app.current_school_id is already set for this transaction.
          await (tx as any).execute(sql`ROLLBACK TO SAVEPOINT sp_set_sec_gate`).catch(() => {});
        }
      }
    }
    return await activeTxStorage.run({ mode: "tenant", schoolId, tx }, () => txCallback(tx));
  });
}

/**
 * Executes a callback within a transactional context scoped for authentication
 * lookups BEFORE a session exists (e.g. NextAuth authorize() lookup by email).
 * Sets `app.current_role = 'SYSTEM_AUTH'` locally for the transaction.
 */
export async function withAuthContext<T>(
  txCallback: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const enforceAppRole = !shouldSkipTransactionAppRole();
  return await db.transaction(async (tx) => {
    if (typeof (tx as any)?.execute === "function") {
      if (enforceAppRole) {
        await (tx as any).execute(
          sql`SELECT set_config('role', 'schoolmitra_app', true), set_config('app.current_role', 'SYSTEM_AUTH', true)`,
        );
      } else {
        await (tx as any).execute(
          sql`SELECT set_config('app.current_role', 'SYSTEM_AUTH', true)`,
        );
      }
    }
    return await txCallback(tx);
  });
}

/**
 * Executes a callback within a transactional context scoped for platform super-admin operations.
 * Sets `app.current_role = 'PLATFORM_ADMIN'` locally for the transaction.
 *
 * SECURITY: Under the 13 RLS table policies, PLATFORM_ADMIN is granted read-only
 * access in USING (excluded from WITH CHECK). Cross-tenant writes outside withTenant(schoolId)
 * are rejected by RLS.
 */
export async function withPlatformContext<T>(
  txCallback: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const current = activeTxStorage.getStore();
  if (current?.mode === "platform") {
    return await txCallback(current.tx);
  }
  const enforceAppRole = !shouldSkipTransactionAppRole();
  return await db.transaction(async (tx) => {
    if (typeof (tx as any)?.execute === "function") {
      if (enforceAppRole) {
        await (tx as any).execute(
          sql`SELECT set_config('role', 'schoolmitra_app', true), set_config('app.current_role', 'PLATFORM_ADMIN', true)`,
        );
      } else {
        await (tx as any).execute(
          sql`SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)`,
        );
      }
    }
    return await activeTxStorage.run({ mode: "platform", tx }, () => txCallback(tx));
  });
}
