---
description: Guardrails for multi-role authentication, school provisioning grants, tenant HMAC isolation, and basePath-safe PWA/login assets
globs: ["backend/src/lib/auth/**", "backend/src/lib/serverAuth.ts", "backend/src/lib/impersonation.ts", "backend/src/lib/auditLogger.ts", "backend/src/lib/routeGuards.ts", "backend/src/lib/*Cache.ts", "backend/src/lib/cache*.ts", "backend/src/lib/tenant.ts", "database/src/tenant.ts", "frontend/src/lib/routeGuards.ts", "frontend/src/components/providers/Providers.tsx", "frontend/public/sw.js", "frontend/src/app/(auth)/**", "frontend/src/app/(super-admin)/**", "frontend/src/app/api/auth/**", "frontend/src/app/api/demo/**", "frontend/src/app/api/super-admin/**", "frontend/src/app/actions/onboard.ts", "database/src/migrations/**"]
---

# Auth, School Provisioning & Tenant Isolation Guardrails

## 1. Runtime DB Role Grants (`schoolmitra_app`)
- The Next.js application pool connects as `schoolmitra_app` (non-superuser, RLS-enforced).
- Whenever adding or modifying migrations (especially security hardening or `REVOKE ALL` blocks), verify `schoolmitra_app` retains required privileges on:
  - **Auth & Sessions:** `SELECT, UPDATE` on `super_admin_users`; `SELECT, INSERT, UPDATE, DELETE` on `sessions`, `password_reset_tokens`, `email_verification_tokens`; `SELECT, INSERT, UPDATE` on `impersonation_sessions`; `SELECT, INSERT` on `platform_audit_logs`.
  - **School Provisioning:** `SELECT, INSERT, UPDATE` on `schools` so `/onboard` and Super Admin provisioning succeed.
  - **All New Tenant Tables:** Explicit `GRANT` + RLS policies (`USING` and `WITH CHECK` on `school_id`) registered in `database/src/migrations/meta/_journal.json` so Render `preDeployCommand` (`db:migrate`) executes them.

## 2. Tenant HMAC Secret Parity (`withTenant` vs `migrate.ts`)
- `TenantSecurityService.getSigningSecret()` in `backend/src/lib/tenant.ts` MUST stay aligned with `database/src/migrate.ts`:
  - Resolve `DATABASE_TENANT_HMAC_KEY || ENCRYPTION_KEY || AUTH_SECRET`.
  - In `NODE_ENV === "production"`, still fail fast if the resolved secret is missing or `< 32` characters (never fall back to a hardcoded dev string).
- Never let `withTenant()` throw inside NextAuth `authorize()` due to an unaligned env var name — that breaks login for every tenant role (`SCHOOL_ADMIN`, `PRINCIPAL`, `TEACHER`, `ACCOUNTANT`, `PARENT`, `STUDENT`, `DRIVER`) with `error=Configuration`.

## 3. Zero Hardcoded Login Credentials
- NEVER hardcode passwords or Super Admin emails in client components (`login-form.tsx`, `DemoTopBanner.tsx`, quick-fill buttons) or auth providers.
- Super Admin credentials (`SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`) must come strictly from environment variables (`.env` / Render env) for seeding (`manage_super_admin.ts`, `migrate.ts`).
- Demo role launches and role switching must:
  1. Resolve active demo schools (`feature_flags->>'demo_tenant' = 'true'`) and role emails from PostgreSQL (`/api/demo/personas`, `/api/demo/launch`).
  2. Authenticate via a short-lived HMAC-signed `demoToken` verified against PostgreSQL `demo_tenant === true` in `authorize()` (never permitted for `super_admin_users` or non-demo schools).

## 4. `NEXT_PUBLIC_BASE_PATH` (`/educore`) Asset & Auth Safety
- Prefix all static `<Image>` / `<link>` / `navigator.serviceWorker.register(...)` / `fetch("/api/...")` URLs with `process.env.NEXT_PUBLIC_BASE_PATH || ""`.
- Keep `frontend/public/manifest.json` URLs relative (`./icon.svg`, `./?source=pwa`) and derive `SW_BASE_PATH` dynamically in `frontend/public/sw.js` from `self.location.pathname`.

## 5. Super Admin Validation & Impersonation Boundaries
- **Authoritative `SUPER_ADMIN` Identity Source**: Always validate `SUPER_ADMIN` sessions synchronously against `super_admin_users.is_active` via `withPlatformContext()` (`serverAuth.ts`, `auth/index.ts`, `(super-admin)/layout.tsx` via `getCachedSession()`). NEVER fall back to `users`, and NEVER introduce cross-request/Redis authorization or revocation caches (preserve immediate deactivation).
- **Impersonation Privilege Scoping**: While an `sm_impersonation` cookie is active:
  - Enforce effective `SCHOOL_ADMIN` permissions and block platform-level `SUPER_ADMIN` mutations until impersonation exits.
  - Validate cookie HMAC signature, expiry, `superAdminId === session.user.id`, and active UUID target school before granting target tenant context.
  - Permit impersonation teardown strictly via verified `POST /api/super-admin/impersonation/exit`.

## 6. RLS-Safe Audit Persistence & Shared Test Mock Safety
- **No Fake Zero-UUID Tenant Rows**: Persist tenant audit/security events to `audit_logs` inside verified `withTenant(validSchoolId, ...)` so `security.is_tenant_verified(school_id)` passes with zero `42501` RLS errors.
- **Platform Audit Fallback**: Route null-tenant, unknown-login, and non-tenant `SUPER_ADMIN` security events to append-only `platform_audit_logs` instead of fabricating `"00000000-0000-0000-0000-000000000000"` `school_id` rows.
- **Lazy `db` Access in Shared Helpers**: Never destructure `const { db } = dbModule` at module top level in backend modules imported by frontend routes (`auditLogger.ts`). Resolve via a helper (`function getDb() { return dbModule.db; }`) so Vitest suites mocking `@schoolmitra/database` without a `db` export do not throw at import time. Restrict synthetic non-UUID tenant mock handling strictly to `Boolean(process.env.VITEST)`.

## 7. PgBouncer Transaction-Mode Role Enforcement
- Do NOT rely solely on pool `onConnect` `SET ROLE schoolmitra_app` under PgBouncer transaction pooling.
- Coalesce transaction-scoped `set_config('role', 'schoolmitra_app', true)` into the single transaction setup `SELECT` inside `withTenant`, `withAuthContext`, and `withPlatformContext` (and `SET LOCAL ROLE schoolmitra_app` inside report sessions), skipping redundant `onConnect` `SET ROLE` when `getDatabaseUsername` is already `schoolmitra_app` or `schoolmitra_app_login`.

## 8. Multi-Tenant Cache & Service Worker Isolation
- **Redis L1 Consistency**: On Redis Pub/Sub reconnect, emit `all_flush` so every worker purges pre-disconnect L1 caches; cap financial L1 TTLs conservatively (`<= 60s`), scope tag eviction by `t:${schoolId}:`, and coalesce cold dashboard/finance misses.
- **Service Worker Scope (`sw.js`)**: Never cache authenticated HTML, `_rsc=`, non-GET requests, or general `/api/*` responses in Service Worker Cache Storage. For explicitly permitted offline exam documents (`AC-P8`), verify `sessionEpoch` & `activeSessionScope` before `cache.put`, and dispatch `CLEAR_AUTH_CACHE` (`purgeServiceWorker: true`) on every authenticated user, tenant, role, logout, or impersonation transition.
