#!/usr/bin/env node
/**
 * scripts/bootstrap-app-role.mjs
 * Idempotently provisions schoolmitra_app (NOLOGIN NOINHERIT) and
 * schoolmitra_app_login (LOGIN, password from APP_DB_PASSWORD or fallback)
 * for local dev and CI non-owner RLS proof runs.
 *
 * HARD ABORT in production — never weaken prod security.
 */
import { createRequire } from "module";
import { readFileSync } from "fs";

const require = createRequire(new URL("../database/package.json", import.meta.url));
require("dotenv").config();
const pg = require("pg");

const env = process.env.NODE_ENV ?? "development";
if (env === "production") {
  console.error("ABORT: bootstrap-app-role.mjs must not run in production. Set NODE_ENV != production.");
  process.exit(1);
}

const connStr =
  process.env.MIGRATION_DATABASE_URL ??
  process.env.DATABASE_URL ??
  "postgresql://schoolmitra:password123@localhost:5432/schoolmitra_test";

const appPassword =
  process.env.APP_DB_PASSWORD ?? "schoolmitra_app_secure";

const client = new pg.Client({ connectionString: connStr });

async function run() {
  await client.connect();
  console.log("[bootstrap-app-role] Connected to:", connStr.replace(/:[^:@]+@/, ":***@"));

  // 1. Ensure schoolmitra_app (group role, NOLOGIN NOINHERIT)
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
        CREATE ROLE schoolmitra_app NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
      END IF;
      -- Ensure it is never superuser or bypassrls
      ALTER ROLE schoolmitra_app NOLOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS;
    END $$;
  `);
  console.log("[bootstrap-app-role] schoolmitra_app group role ensured.");

  // 2. Ensure schoolmitra_app_login (LOGIN, can inherit schoolmitra_app)
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app_login') THEN
        CREATE ROLE schoolmitra_app_login LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS
          PASSWORD '${appPassword.replace(/'/g, "''")}';
      END IF;
      ALTER ROLE schoolmitra_app_login LOGIN INHERIT NOSUPERUSER NOBYPASSRLS
        PASSWORD '${appPassword.replace(/'/g, "''")}';
    END $$;
  `);
  console.log("[bootstrap-app-role] schoolmitra_app_login login role ensured.");

  // 3. Grant group membership
  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_auth_members m
        JOIN pg_roles g ON g.oid = m.roleid
        JOIN pg_roles u ON u.oid = m.member
        WHERE g.rolname = 'schoolmitra_app' AND u.rolname = 'schoolmitra_app_login'
      ) THEN
        GRANT schoolmitra_app TO schoolmitra_app_login;
      END IF;
    END $$;
  `);
  console.log("[bootstrap-app-role] Membership schoolmitra_app -> schoolmitra_app_login granted.");

  // 4. Schema and table grants (matches 0030 + 0060 grants)
  const dbName = connStr.split("/").pop()?.split("?")[0] ?? "schoolmitra_test";
  await client.query(`GRANT CONNECT ON DATABASE "${dbName}" TO schoolmitra_app;`);
  await client.query(`GRANT USAGE ON SCHEMA public TO schoolmitra_app;`);
  await client.query(`GRANT USAGE ON SCHEMA security TO schoolmitra_app;`);
  await client.query(`GRANT USAGE ON SCHEMA extensions TO schoolmitra_app;`);
  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO schoolmitra_app;`);
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO schoolmitra_app;`);
  await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA security TO schoolmitra_app;`);
  await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO schoolmitra_app;`);
  console.log("[bootstrap-app-role] Schema/table grants applied.");

  // 5. Print role status (non-secret)
  const result = await client.query(`
    SELECT rolname, rolsuper, rolbypassrls, rolcanlogin, rolinherit
    FROM pg_roles
    WHERE rolname IN ('schoolmitra_app', 'schoolmitra_app_login')
    ORDER BY rolname;
  `);
  console.log("[bootstrap-app-role] Role status:");
  result.rows.forEach(r => console.log(" ", JSON.stringify(r)));

  await client.end();
  console.log("[bootstrap-app-role] Done.");
}

run().catch(err => {
  console.error("[bootstrap-app-role] FATAL:", err.message);
  process.exit(1);
});
