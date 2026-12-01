import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Pool, PoolClient } from "pg";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints?: boolean;
}

const NON_TX_MARKER_REGEX =
  /(?:--\s*drizzle:no-transaction|--\s*no-transaction|\b(?:CREATE|DROP|REINDEX)\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\b)/i;

const CREATE_INDEX_CONCURRENTLY_REGEX =
  /CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?([a-zA-Z0-9_]+)"?\.)?"?([a-zA-Z0-9_]+)"?/gi;

export function isNonTransactionalMigrationSql(sqlText: string): boolean {
  return NON_TX_MARKER_REGEX.test(sqlText);
}

export function extractConcurrentIndexNames(sqlText: string): Array<{ schema: string; name: string }> {
  const results: Array<{ schema: string; name: string }> = [];
  let match: RegExpExecArray | null;
  CREATE_INDEX_CONCURRENTLY_REGEX.lastIndex = 0;
  while ((match = CREATE_INDEX_CONCURRENTLY_REGEX.exec(sqlText)) !== null) {
    const schema = match[1] || "public";
    const name = match[2];
    if (name) {
      results.push({ schema, name });
    }
  }
  return results;
}

function splitSqlStatements(sqlText: string): string[] {
  return sqlText
    .split("--> statement-breakpoint")
    .map((stmt) => stmt.trim())
    .filter((stmt) => {
      if (!stmt) return false;
      const withoutLineComments = stmt
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim();
      return withoutLineComments.length > 0;
    });
}

async function cleanupInvalidConcurrentIndexes(
  client: PoolClient,
  indexes: Array<{ schema: string; name: string }>,
): Promise<void> {
  for (const { schema, name } of indexes) {
    const invalidRes = await client.query<{ indisvalid: boolean }>(
      `SELECT i.indisvalid
       FROM pg_index i
       JOIN pg_class c ON c.oid = i.indexrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relname = $2
       LIMIT 1`,
      [schema, name],
    );
    if (invalidRes.rows[0] && invalidRes.rows[0].indisvalid === false) {
      const safeIdent = `"${schema.replace(/"/g, '""')}"."${name.replace(/"/g, '""')}"`;
      console.warn(
        `[Migrate] Detected leftover INVALID concurrent index ${safeIdent}; dropping CONCURRENTLY before retry.`,
      );
      await client.query(`DROP INDEX CONCURRENTLY IF EXISTS ${safeIdent}`);
    }
  }
}

async function ensureDrizzleMigrationsTable(pool: Pool): Promise<number> {
  await pool.query(`CREATE SCHEMA IF NOT EXISTS "drizzle"`);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `);
  const lastRes = await pool.query<{ created_at: string }>(
    `SELECT id, hash, created_at
     FROM "drizzle"."__drizzle_migrations"
     ORDER BY created_at DESC
     LIMIT 1`,
  );
  return lastRes.rows[0]?.created_at ? Number(lastRes.rows[0].created_at) : -1;
}

/**
 * Runs Drizzle migrations while safely supporting non-transactional migrations
 * (`CREATE INDEX CONCURRENTLY` / `DROP INDEX CONCURRENTLY`) outside `BEGIN ... COMMIT`
 * blocks (avoiding PostgreSQL SQLSTATE `25001`), preserving exact journal order and
 * Drizzle `__drizzle_migrations` tracking.
 */
export async function executePendingMigrations<TSchema extends Record<string, unknown>>(
  pool: Pool,
  db: NodePgDatabase<TSchema>,
  migrationsFolder: string,
): Promise<void> {
  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");
  if (!fs.existsSync(journalPath)) {
    await migrate(db, { migrationsFolder });
    return;
  }

  const journal = JSON.parse(fs.readFileSync(journalPath, "utf8")) as {
    entries: JournalEntry[];
  };
  const lastCreatedAt = await ensureDrizzleMigrationsTable(pool);
  const pendingEntries = journal.entries.filter((entry) => entry.when > lastCreatedAt);

  if (pendingEntries.length === 0) {
    return;
  }

  const hasNonTx = pendingEntries.some((entry) => {
    const filePath = path.join(migrationsFolder, `${entry.tag}.sql`);
    if (!fs.existsSync(filePath)) return false;
    return isNonTransactionalMigrationSql(fs.readFileSync(filePath, "utf8"));
  });

  if (!hasNonTx) {
    await migrate(db, { migrationsFolder });
    return;
  }

  for (const entry of pendingEntries) {
    const filePath = path.join(migrationsFolder, `${entry.tag}.sql`);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing migration file: ${filePath}`);
    }
    const rawSql = fs.readFileSync(filePath, "utf8");
    const hash = crypto.createHash("sha256").update(rawSql).digest("hex");
    const statements = splitSqlStatements(rawSql);

    if (isNonTransactionalMigrationSql(rawSql)) {
      console.log(
        `[Migrate] Executing non-transactional migration ${entry.tag} in autocommit mode (CONCURRENTLY)...`,
      );
      const client = await pool.connect();
      try {
        const txCheck = await client.query<{ active: boolean }>(
          `SELECT pg_current_xact_id_if_assigned() IS NOT NULL AS active`,
        );
        if (txCheck.rows[0]?.active) {
          throw new Error(
            `Cannot run non-transactional migration ${entry.tag} inside an open transaction.`,
          );
        }

        const concurrentIndexes = extractConcurrentIndexNames(rawSql);
        await cleanupInvalidConcurrentIndexes(client, concurrentIndexes);

        for (const stmt of statements) {
          await client.query(stmt);
        }

        await client.query(
          `INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ($1, $2)`,
          [hash, entry.when],
        );
      } catch (err) {
        console.error(
          `[Migrate FATAL] Non-transactional migration ${entry.tag} failed. Check for INVALID indexes (SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid), run DROP INDEX CONCURRENTLY IF EXISTS <index>, and retry db:migrate.`,
        );
        throw err;
      } finally {
        client.release();
      }
    } else {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const stmt of statements) {
          await client.query(stmt);
        }
        await client.query(
          `INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ($1, $2)`,
          [hash, entry.when],
        );
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }
  }
}
