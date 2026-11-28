# CI RLS Bootstrap: Non-Owner App Role Setup

This document explains how `schoolmitra_app_login` (the non-owner, non-superuser PostgreSQL role) is provisioned for local development and CI, enabling runtime RLS proof tests (`s4_rls_proofs.test.ts`, `runtimeRlsCatalogIsolation.test.ts`, etc.) to run against an actual restricted role.

## Why This Exists

SchoolMitra's production PostgreSQL setup uses two separate DB connections:
- **Owner role** (`DATABASE_URL`): Full DDL + DML access, used by migrations and the application server.
- **App role** (`APP_DATABASE_URL`): `schoolmitra_app_login` with `schoolmitra_app` grants — no SUPERUSER, no BYPASSRLS. Used by RLS proof tests to verify that Row Level Security actually blocks cross-tenant access.

In production, `migrate.ts` enforces `NOLOGIN` on `schoolmitra_app_login` (S7-T1 hardening). The bootstrap script explicitly refuses to run with `NODE_ENV=production`.

## Local Development Setup

```bash
# From the monorepo root
pnpm db:bootstrap-app-role
```

This creates/updates:
- `schoolmitra_app` (NOLOGIN NOINHERIT group role)
- `schoolmitra_app_login` (LOGIN, inherits `schoolmitra_app`, password from `APP_DB_PASSWORD` env or fallback `schoolmitra_app_secure`)

Then set `APP_DATABASE_URL` in your `.env`:
```
APP_DATABASE_URL=postgresql://schoolmitra_app_login:schoolmitra_app_secure@localhost:5444/schoolmitra_erp
```

## GitHub Actions CI Setup

The `ci.yml` workflow runs `pnpm db:bootstrap-app-role` automatically after migrations and before the backend Vitest suite. The step uses:
- `MIGRATION_DATABASE_URL` / `DATABASE_URL`: the CI superuser connection
- `APP_DB_PASSWORD`: `schoolmitra_app_secure` (CI default, not a production secret)
- `NODE_ENV: test` (prevents the production abort guard from triggering)

## Security Invariants

- `schoolmitra_app_login` has `rolsuper = false` and `rolbypassrls = false` — RLS policies are enforced.
- Writes (`INSERT`, `UPDATE`, `DELETE`) without verified tenant scope return `0 rows` or `42501` for PLATFORM_ADMIN.
- This script **hard-aborts** when `NODE_ENV === "production"`.
