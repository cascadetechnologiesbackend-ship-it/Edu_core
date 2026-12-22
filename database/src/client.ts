import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import {
  createPoolConfig,
  getAppDatabaseUrl,
  getDatabaseUsername,
  isTransactionPooledUrl,
  normalizeConnectionString,
} from "./neonEnv";
import { BudgetQueryLogger } from "./queryLogger";

// ─── Connection Pool ──────────────────────────────────────────────────────────

const globalForDb = globalThis as unknown as {
  pool: Pool | undefined;
};

const skipSetRole =
  process.env["DB_SKIP_SET_ROLE"] === "true" ||
  process.env["npm_lifecycle_event"]?.includes("seed") ||
  process.env["npm_lifecycle_event"]?.includes("migrate") ||
  process.env["npm_lifecycle_event"]?.includes("reset");

const appDatabaseUrl = normalizeConnectionString(getAppDatabaseUrl());
const appDatabaseUsername = getDatabaseUsername(appDatabaseUrl);
const isDirectNonOwnerRole =
  appDatabaseUsername === "schoolmitra_app" ||
  appDatabaseUsername === "schoolmitra_app_login";
const isTransactionPooled = isTransactionPooledUrl(appDatabaseUrl);

const poolConfig = createPoolConfig(appDatabaseUrl);

if (!skipSetRole && !isDirectNonOwnerRole) {
  (poolConfig as unknown as { onConnect?: (client: any) => Promise<void> }).onConnect = async (
    client: any,
  ) => {
    try {
      await client.query("SET ROLE schoolmitra_app;");
      if (
        process.env["DEBUG_DB_ROLES"] === "true" ||
        process.env["NODE_ENV"] === "development"
      ) {
        try {
          const res = await client.query(
            "SELECT current_user, current_setting('role', true) AS active_role;",
          );
          console.log(
            `[DB Pool] Connection established as ${res.rows[0]?.current_user} (role: ${res.rows[0]?.active_role}, pooled=${isTransactionPooled})`,
          );
        } catch {}
      }
    } catch (err: any) {
      console.error(
        "[FATAL] Failed to set role schoolmitra_app on application connection:",
        err?.message || err,
      );
      if (process.env["NODE_ENV"] === "production") {
        throw new Error(
          `Production DB connection failed to assume schoolmitra_app: ${err?.message || err}`,
        );
      }
      throw err;
    }
  };
}

const pool = globalForDb.pool ?? new Pool(poolConfig);

if (process.env["NODE_ENV"] !== "production") {
  globalForDb.pool = pool;
}

// ─── Drizzle Client ───────────────────────────────────────────────────────────

export const budgetQueryLogger = new BudgetQueryLogger();

export const db = drizzle(pool, {
  schema,
  logger: budgetQueryLogger,
});

export type Db = typeof db;

// ─── Multi-Tenancy & Query Timeout Helpers ────────────────────────────────────

/**
 * Runs queries inside a dedicated analytical session with extended statement_timeout (up to 30s).
 * Normative PF-R100: Normal OLTP statements budget 2s; report queries on replica budget 30s.
 */
export async function withReportSession<T>(
  cb: (tx: Db) => Promise<T>,
  timeoutMs = 30000,
): Promise<T> {
  return await db.transaction(async (tx) => {
    if (!skipSetRole) {
      await tx.execute(sql.raw(`SET LOCAL ROLE schoolmitra_app`));
    }
    await tx.execute(sql.raw(`SET LOCAL statement_timeout = '${timeoutMs}ms'`));
    return await cb(tx as any);
  });
}
