import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  isNonTransactionalMigrationSql,
  extractConcurrentIndexNames,
  executePendingMigrations,
} from "../../../../database/src/migrationRunner";

describe("Non-Transactional CONCURRENTLY Migration Runner", () => {
  it("detects CONCURRENTLY and -- no-transaction migration SQL accurately", () => {
    expect(
      isNonTransactionalMigrationSql(
        "CREATE INDEX CONCURRENTLY IF NOT EXISTS students_school_created_idx ON public.students (school_id, created_at DESC);",
      ),
    ).toBe(true);
    expect(isNonTransactionalMigrationSql("-- no-transaction\nDROP INDEX CONCURRENTLY IF EXISTS foo;")).toBe(
      true,
    );
    expect(isNonTransactionalMigrationSql("ALTER TABLE students ADD COLUMN note text;")).toBe(false);
  });

  it("extracts schema and index names from CREATE INDEX CONCURRENTLY statements", () => {
    const indexes = extractConcurrentIndexNames(`
      CREATE INDEX CONCURRENTLY IF NOT EXISTS students_school_created_idx ON public.students (school_id, created_at DESC);
      CREATE INDEX CONCURRENTLY IF NOT EXISTS "public"."custom_idx" ON public.fee_payments (school_id);
    `);
    expect(indexes).toEqual([
      { schema: "public", name: "students_school_created_idx" },
      { schema: "public", name: "custom_idx" },
    ]);
  });

  it("executes pending CONCURRENTLY statements in autocommit mode without BEGIN/COMMIT and cleans INVALID leftover index", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "r2-mig-test-"));
    const migDir = path.join(tmpDir, "migrations");
    fs.mkdirSync(path.join(migDir, "meta"), { recursive: true });
    fs.writeFileSync(
      path.join(migDir, "meta", "_journal.json"),
      JSON.stringify({
        entries: [{ idx: 0, version: "7", when: 1796100000000, tag: "0093_test_conc" }],
      }),
    );
    fs.writeFileSync(
      path.join(migDir, "0093_test_conc.sql"),
      `-- no-transaction\nCREATE INDEX CONCURRENTLY IF NOT EXISTS test_idx ON public.students (school_id);\n`,
    );

    const executedSql: string[] = [];
    const mockClient = {
      query: vi.fn(async (sqlStr: string) => {
        executedSql.push(sqlStr);
        if (sqlStr.includes("pg_current_xact_id_if_assigned")) {
          return { rows: [{ active: false }] };
        }
        if (sqlStr.includes("FROM pg_index")) {
          return { rows: [{ indisvalid: false }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const mockPool = {
      query: vi.fn(async (sqlStr: string) => {
        if (sqlStr.includes("ORDER BY created_at DESC")) {
          return { rows: [{ created_at: "1796000000000" }] };
        }
        return { rows: [] };
      }),
      connect: vi.fn(async () => mockClient),
    } as any;

    await executePendingMigrations(mockPool, {} as any, migDir);

    expect(executedSql.some((s) => s === "BEGIN" || s === "COMMIT")).toBe(false);
    expect(executedSql.some((s) => s.includes('DROP INDEX CONCURRENTLY IF EXISTS "public"."test_idx"'))).toBe(
      true,
    );
    expect(executedSql.some((s) => s.includes("CREATE INDEX CONCURRENTLY IF NOT EXISTS test_idx"))).toBe(
      true,
    );
    expect(executedSql.some((s) => s.includes('INSERT INTO "drizzle"."__drizzle_migrations"'))).toBe(true);
    expect(mockClient.release).toHaveBeenCalledTimes(1);

    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
});
