-- ============================================================================
-- SchoolMitra Staging / Production RDS PostgreSQL Setup & RLS Verification
-- Run using MIGRATION_DATABASE_URL (schema owner / RDS master) AFTER running
-- Drizzle migrations including 0098 and 0099.
-- Idempotent & safe to re-run on every release.
-- ============================================================================

-- 1. Create least-privilege runtime role if missing (replace placeholder password in secret manager)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'schoolmitra_app') THEN
    CREATE ROLE schoolmitra_app LOGIN PASSWORD 'REPLACE_VIA_SECRET_MANAGER_OR_ALTER_ROLE'
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;
  ELSE
    ALTER ROLE schoolmitra_app
      NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;
  END IF;
END
$$;

-- 2. Verify runtime role CANNOT bypass RLS (both MUST return false / 'f')
SELECT rolname, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole
FROM pg_roles
WHERE rolname = 'schoolmitra_app';

-- 3. Grant schema usage & DML on all current tables and sequences (incl. 0098 & 0099)
GRANT USAGE ON SCHEMA public TO schoolmitra_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO schoolmitra_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO schoolmitra_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO schoolmitra_app;

-- 4. Ensure future tables/sequences created by schema owner inherit runtime grants
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO schoolmitra_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO schoolmitra_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO schoolmitra_app;

-- 5. Confirm forced RLS coverage count (expect 200+ forced RLS tables)
SELECT
  COUNT(*) FILTER (WHERE c.relrowsecurity)     AS rls_enabled_tables,
  COUNT(*) FILTER (WHERE c.relforcerowsecurity) AS rls_forced_tables,
  COUNT(*)                                     AS total_public_tables
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind = 'r';

-- 6. Spot-check migrations 0098 & 0099 columns exist
SELECT table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'students' AND column_name IN ('name_as_per_aadhaar', 'dob_as_per_aadhaar', 'has_aadhaar'))
    OR (table_name = 'transfer_certificates' AND column_name = 'udise_dropbox_released')
    OR (table_name = 'users' AND column_name = 'mobile_search_hash')
  )
ORDER BY table_name, column_name;

-- Note on RDS TLS:
-- Append `?sslmode=require` (or configure AWS RDS CA bundle via NODE_EXTRA_CA_CERTS)
-- in DATABASE_URL and MIGRATION_DATABASE_URL.
