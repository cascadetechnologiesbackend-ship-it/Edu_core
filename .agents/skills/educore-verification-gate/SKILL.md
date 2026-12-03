---
name: educore-verification-gate
description: >-
  Use this skill when running full Edu_core pre-merge verification gates on Windows,
  including isolated NEXT_DIST_DIR builds alongside an active dev server, bundle budget
  checks, RBAC/RLS/migration security audits, Vitest backend serial re-checks, Playwright
  login navigation, and local multi-tenant load benchmarks.
---

# Edu_core Full Verification Gate

## 1. Windows PowerShell 5.1 Command Conventions
- Chain commands with `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }` (never `&&`).
- Single-quote Next.js route-group paths: `'frontend/src/app/(admin)/hr/__tests__/s18-guard-matrix.test.ts'`.
- Use `Select-String` instead of `rg` when ripgrep is absent on Windows.

## 2. Static, Security, Migration & Type Audits
Run from repo root after the final edit:
1. `pnpm type-check; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`
2. `pnpm lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`
3. `pnpm audit:exam-rbac; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`
4. `pnpm audit:unscoped-writes; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`
5. `pnpm audit:lifecycle; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`
6. `node scripts/audit-rls-coverage.mjs; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`
7. `pnpm audit:tx-concurrency; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`
8. `pnpm --filter @schoolmitra/database db:check-migrations; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`

## 3. Isolated Production Build & Bundle Budget Gate (Safe With Active `next dev`)
Bypass Turbo `.next/**` output caching by running `next build` directly with `NEXT_DIST_DIR`:

```powershell
$env:NEXT_DIST_DIR = ".next-verify"
Push-Location frontend
try {
  pnpm exec next build
  if ($LASTEXITCODE -ne 0) { throw "next build failed" }
  node scripts/check-bundle-budgets.mjs
  if ($LASTEXITCODE -ne 0) { throw "budget check failed" }
} finally {
  Pop-Location
  Remove-Item -Recurse -Force frontend/.next-verify -ErrorAction SilentlyContinue
  git checkout -- frontend/tsconfig.json
  git status --short
}
```

Confirm exit code `0`, `ALL BUNDLE BUDGETS PASSED (PF-R02)`, and clean `git status --short`.

## 4. Vitest Execution & Known Shared-DB Nuances
- Run `frontend` first, then `backend` sequentially (avoid running both live-DB suites concurrently against `127.0.0.1:5444`):
  - `pnpm --filter @schoolmitra/frontend exec vitest run --reporter=default`
  - `pnpm --filter @schoolmitra/backend exec vitest run --reporter=default`
- Note: `@schoolmitra/database` has no `vitest` dependency; verify migrations with `db:check-migrations` / `db:migrate`.
- Timing-sensitive integration tests (`examTimetableGenerator.test.ts`, `schoolDataExport.test.ts`) can time out under parallel Vitest load; re-verify them individually in serial mode before classifying a regression.
- If `examEnrollments.test.ts` (`57014`), `examE2ELifecycleRehearsal.test.ts`, or `fullSchoolLifecycleE2E.test.ts` fail on persistent `Isolation School A` (`a1111111-...`), inspect cumulative table row counts before modifying production code (`statement_timeout = 2000` applies).

## 5. Live Playwright & Multi-Tenant Staged Benchmark Gotchas
- On `/login`, click the exact `"Sign In"` tab button (`page.getByRole('button', { name: 'Sign In', exact: true })`) before filling `#login-email` and `#login-password` (default tab is Demo Launcher).
- Never benchmark against production. Run `scripts/load-test-multitenant.mjs` strictly against a local isolated server (`--stages=50,100,200,300,500 --iters=3 --ramp-ms=2000 --think-ms=50`) and record `p50`/`p75`/`p90`/`p95`/`p99`, HTTP status distribution, CPU/memory, event-loop lag, and `crossTenantLeaks`.

## 6. CI Parity, Seed & Docker Guardrails
- **Parallel Vitest Isolation**: Never share `ISOLATION_IDS.schoolA.studentId` for custom `result_snapshots` (`seedIsolationSchools()` flips `is_current = false` for `setup_id <> schoolA.setupId`). Wait for async UI hydration (`!disabled`) before clicking action buttons in RTL tests.
- **Database Seeding (`db:seed`)**: Clear tables via transactional `TRUNCATE TABLE ... RESTART IDENTITY CASCADE` with `SET LOCAL statement_timeout = 120000` (excluding `drizzle*` / `__drizzle*`), never manual per-table `db.delete(...)`.
- **RBAC Page Guards**: Call `requireAuth()` (no role list) before `assertRouteAccess()` so authenticated users without access redirect to their role dashboard instead of `/login`.
- **Docker `deps` Stage**: Copy `.pnpmfile.cjs` and every workspace `package.json` in `pnpm-workspace.yaml` (including `packages/entity-engine`) before `pnpm install --frozen-lockfile`.
