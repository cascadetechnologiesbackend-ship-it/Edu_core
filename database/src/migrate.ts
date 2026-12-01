import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import path from "path";
import { fileURLToPath } from "url";
import { ensureSuperAdmin } from "./manage_super_admin";
import {
  createPoolConfig,
  getMigrationDatabaseDetails,
  loadLocalEnvFiles,
} from "./neonEnv";

loadLocalEnvFiles();

const migrationDetails = getMigrationDatabaseDetails();

const pool = new Pool(
  createPoolConfig(migrationDetails.url, { isMigration: true }),
);

const db = drizzle(pool);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function sanitizeMigrationHistory(client: Pool) {
  try {
    const tableCheck = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables 
        WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations'
      ) AS exists;
    `);

    if (!tableCheck.rows[0]?.exists) {
      return;
    }

    const { rows } = await client.query(
      `SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id ASC;`
    );
    console.log(`[Migrate] Found ${rows.length} existing migration records in DB.`);

    // Normalize legacy timestamps that were renumbered in commit 95d99ea:
    // Migration 0006 was formerly 1791114978995 -> normalize to 1786958891444
    // Migration 0005 was formerly 1790800000000 -> normalize to 1786458891444
    // Migration 0004 was formerly 1790785323538 -> normalize to 1785958891444
    const fixResult = await client.query(`
      UPDATE drizzle.__drizzle_migrations 
      SET created_at = CASE 
        WHEN created_at = 1791114978995 THEN 1786958891444
        WHEN created_at = 1790800000000 THEN 1786458891444
        WHEN created_at = 1790785323538 THEN 1785958891444
        ELSE created_at
      END
      WHERE created_at IN (1791114978995, 1790800000000, 1790785323538);
    `);
    if ((fixResult.rowCount ?? 0) > 0) {
      console.log(`[Migrate] Normalized ${fixResult.rowCount} legacy migration timestamp(s).`);
    }

    // Check if account_ledger_transactions table exists in public schema
    const altCheck = await client.query(`
      SELECT EXISTS (
        SELECT 1 FROM information_schema.tables 
        WHERE table_schema = 'public' AND table_name = 'account_ledger_transactions'
      ) AS exists;
    `);
    const hasAlt = Boolean(altCheck.rows[0]?.exists);

    // If account_ledger_transactions does not exist, migration 0013 has not actually run
    // Delete any erroneous records with created_at >= 1790458891444 so Drizzle executes 0013+
    if (!hasAlt) {
      const delResult = await client.query(`
        DELETE FROM drizzle.__drizzle_migrations 
        WHERE created_at >= 1790458891444;
      `);
      if ((delResult.rowCount ?? 0) > 0) {
        console.log(`[Migrate] Pruned ${delResult.rowCount} unapplied migration record(s) so 0013+ can execute.`);
      }
    }
  } catch (err: any) {
    if (err?.code === "28P01") {
      throw err;
    }
    console.warn("[Migrate] Non-fatal notice during migration history check:", err);
  }
}

async function main() {
  console.log("Migration started");
  console.log(
    `[Migrate] Target: ${migrationDetails.sanitized} (source: process.env.${migrationDetails.source})`,
  );
  const migrationsFolder = path.resolve(__dirname, "migrations");
  console.log(`Using migrations folder: ${migrationsFolder}`);

  await sanitizeMigrationHistory(pool);

  // S6-T1 / S7-T1: Production credential closure and APP_DB_PASSWORD enforcement
  const appDbPassword = process.env["APP_DB_PASSWORD"];
  const isProduction = process.env["NODE_ENV"] === "production";

  if (isProduction) {
    const roleCheck = await pool.query(`
      SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app_login') AS exists;
    `);
    const roleExists = Boolean(roleCheck.rows[0]?.exists);

    if (!roleExists && !appDbPassword) {
      throw new Error(
        "[Migrate FATAL] Production environment requires APP_DB_PASSWORD to create schoolmitra_app_login role. Cannot use committed default credentials in production."
      );
    }
  }

  if (appDbPassword) {
    await pool.query(`SELECT set_config('app.app_db_password', $1, false)`, [appDbPassword]);
    console.log("[Migrate] Injected APP_DB_PASSWORD into migration session context.");
  }

  const tenantHmacKey =
    process.env["DATABASE_TENANT_HMAC_KEY"] ||
    process.env["ENCRYPTION_KEY"] ||
    "default-dev-tenant-hmac-key-must-be-at-least-32-chars";
  await pool.query(`SELECT set_config('app.migration_tenant_hmac_key', $1, false)`, [tenantHmacKey]);
  console.log("[Migrate] Injected tenant HMAC configuration into migration session context.");

  const { executePendingMigrations } = await import("./migrationRunner");
  await executePendingMigrations(pool, db, migrationsFolder);
  console.log("Migration completed");

  // Synchronize tenant HMAC secret into protected secret store
  try {
    const provProc = await pool.query(
      `SELECT to_regprocedure('security.provision_tenant_secret(text,text)') as proc;`
    );
    if (provProc.rows[0]?.proc) {
      await pool.query(`SELECT security.provision_tenant_secret('tenant_hmac_primary', $1);`, [tenantHmacKey]);
      console.log("[Migrate] Synchronized tenant HMAC secret into protected secret store.");
    }
  } catch (secErr) {
    console.warn("[Migrate] Notice during tenant secret provisioning:", secErr);
  }

  // S7-T1: In production, enforce NOLOGIN on schoolmitra_app_login to close the credential surface.
  // The application connection pool connects as the owner role and sets session role to schoolmitra_app.
  if (isProduction) {
    const roleExists = (await pool.query(
      `SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app_login') AS exists;`
    )).rows[0]?.exists;
    if (roleExists) {
      await pool.query(`ALTER ROLE schoolmitra_app_login NOLOGIN;`);
      console.log("[Migrate] S7-T1: Hardened production - altered role schoolmitra_app_login to NOLOGIN.");
    }
  }

  try {
    console.log("Checking and seeding default super admin if required...");
    await ensureSuperAdmin();
  } catch (seedErr) {
    console.error("Warning: Failed to ensure super admin during migration:", seedErr);
  }

  await pool.end();
  process.exit(0);
}

main().catch((err: any) => {
  if (err?.code === "28P01") {
    console.error(
      `\n❌ [Migrate FATAL] PostgreSQL password authentication failed for user '${migrationDetails.username ?? "unknown"}' (code: 28P01).\n` +
      `   Connection Source: process.env.${migrationDetails.source}\n` +
      `   Target Host:       ${migrationDetails.host ?? "unknown"}\n` +
      `   Target Database:   ${migrationDetails.database ?? "unknown"}\n\n` +
      `Actionable Resolution for Render Deployment:\n` +
      `1. Open Neon Console (https://console.neon.tech) -> Dashboard -> Connection Details.\n` +
      `2. Verify whether user '${migrationDetails.username ?? "neondb_owner"}' had its password reset or rotated.\n` +
      `3. In Render Dashboard -> Environment Variables for this service:\n` +
      `   - Update '${migrationDetails.source}' with the current, direct (unpooled) Neon connection string.\n` +
      `   - If MIGRATION_DATABASE_URL is set in Render, it overrides DATABASE_URL during db:migrate. Ensure both have the latest credentials.\n` +
      `4. If your password contains special characters (e.g. #, @, %, &, ?), verify they are URL percent-encoded (e.g. '@' -> '%40', '#' -> '%23').\n`
    );
  } else {
    console.error(err);
  }
  process.exit(1);
});
