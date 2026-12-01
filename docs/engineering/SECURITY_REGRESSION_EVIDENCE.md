# EDUCORE Security, Tenant Isolation & Accounting Integrity Evidence

**Verified Branch / Commit:** `engineering/global-performance-engine` @ `555c96b` (base `v11.66.0` `bcdff62`)  
**Verification Scope:** Static security audits, PostgreSQL RLS introspection, post-final-edit Vitest unit/integration suites (parallel & serial), multi-tenant live concurrency probes, and Playwright impersonation browser verification.

---

## 1. Authentication & Synchronous Revocation Boundaries

### 1.1 `SUPER_ADMIN` Authoritative Identity (`super_admin_users`)
- `auth/index.ts` and `serverAuth.ts` resolve `SUPER_ADMIN` synchronously against `super_admin_users.is_active` inside `withPlatformContext()`, never falling back to tenant `users`, and never caching authorization/revocation decisions in Redis.
- Verified on HEAD `555c96b` via:
  - `backend/src/lib/__tests__/superAdminSessionValidation.test.ts`: **10/10 passed**
  - `backend/src/lib/__tests__/authCallbacksRevocation.test.ts`: **3/3 passed** (immediate deactivation revocation on tenant and super-admin identities)
  - `backend/src/lib/__tests__/superAdminLiveDb.test.ts`: **3/3 passed** (real PostgreSQL `super_admin_users` roundtrip)

### 1.2 Impersonation Privilege Scoping & Fail-Closed Boundaries
- Platform-level Super Admin mutations are blocked while `sm_impersonation` is active (`frontend/src/app/(super-admin)/super-admin/schools/__tests__/actions.test.ts`: **3/3 passed**).
- Platform SSR entrypoints under `(super-admin)/layout.tsx` and all 8 `(super-admin)/super-admin/**/page.tsx` routes invoke `requireSuperAdminPlatformPage()` (`frontend/src/lib/superAdminPageGuard.ts`):
  - Active impersonation -> redirects away from `/super-admin/*` to `/dashboard`.
  - Forged/expired/mismatched `sm_impersonation` cookie -> redirects to `/login?error=SessionExpired`.
  - Unit proof (`frontend/src/lib/__tests__/superAdminPageGuard.test.ts`): **6/6 passed**.
  - Live browser proof on `127.0.0.1:3099` (`verify-ui-cwv.mjs` on `555c96b`): Super Admin starts impersonation on `/super-admin/schools` -> lands on `/dashboard` with `sm_impersonation` cookie -> direct visits to `/super-admin/schools` and `/super-admin/audit` redirect to `/dashboard` -> exit clears `sm_impersonation` cookie -> `/super-admin/audit` access restored (`status=200`).
- Impersonation Exit API (`POST /api/super-admin/impersonation/exit`):
  - Unit proof (`frontend/src/app/api/super-admin/impersonation/exit/__tests__/route.test.ts`): **5/5 passed**.
  - Live concurrent RBAC fail-closed probes during `50–500` VU multi-tenant stress run (`load-test-results-final.json`): **115/115 probes** (`5/5` @ 50 VUs, `10/10` @ 100 VUs, `20/20` @ 200 VUs, `30/30` @ 300 VUs, `50/50` @ 500 VUs) returned HTTP `403` / `401` (`sessionTransitionFailures: 0`).

---

## 2. PostgreSQL RLS, Tenant Isolation & Audit Persistence

### 2.1 Static & Schema RLS Coverage
- `node scripts/audit-rls-coverage.mjs`:
  - Total discovered tables: **224**
  - Tenant-owned tables (`school_id`): **202**
  - Tenant tables with `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`: **202 / 202 (0 gaps)**
- `pnpm run audit:exam-rbac`: **0 errors** across 10 examination action files and 18 examination routes.
- `pnpm run audit:unscoped-writes`: **0 findings** across 90 server action files.
- `pnpm run audit:lifecycle`: **PASSED** (strict student lifecycle creation guards, zero dead event publishers, zero hardcoded loopback audit IPs).
- `pnpm run audit:d1-honesty`: **PASSED** (`8/8` live DB checks).

### 2.2 Live Database RLS, Worker & API Persistence Tests (`555c96b`)
- `backend/src/lib/__tests__/s4_rls_proofs.test.ts`: **15/15 passed**
- `backend/src/lib/__tests__/auditRlsPersistence.test.ts`: **7/7 passed** — verifies `audit_logs` writes inside verified `withTenant`, `platform_audit_logs` fallback for null-tenant/anonymous events without zero-UUID fabrication, lazy `db` import compatibility, and `push_notification_logs` `relrowsecurity = true` + `relforcerowsecurity = true` (`tenant_isolation_fence`).
- `backend/src/lib/__tests__/pgBouncerTransactionRls.test.ts`: **3/3 passed** — verifies transaction-scoped `set_config('role', 'schoolmitra_app', true)` + `SET LOCAL` HMAC verification across pooled transaction boundaries.
- `backend/src/workers/__tests__/teacherNotificationWorker.test.ts`: **2/2 passed** — confirms `drainTeacherQuietHoursQueue` enumerates schools via `withPlatformContext()` and queries each tenant inside `withTenant(schoolId, ...)`.
- `frontend/src/app/api/ux-events/__tests__/route.test.ts` + runtime remediation (`4ddf2a3`):
  - Eliminated raw `db.query.users.findFirst` and raw `db.insert(usageEvents)` outside RLS in [route.ts](file:///v:/Cascade/2026/Edu_core/frontend/src/app/api/ux-events/route.ts) by scoping both inside `withTenant(schoolId, ...)`.
  - Unit proof: **3/3 passed**; live `127.0.0.1:3099` load test proof: **`5/5` (50 VUs), `9/9` (100 VUs), `17/17` (200 VUs), `25/25` (300 VUs), `42/42` (500 VUs)** HTTP `200` telemetry writes succeeding under RLS (up from `0%` / HTTP `401` before `4ddf2a3`).
- Cross-tenant data leak check across all `3,562` completed requests (`50 -> 100 -> 200 -> 300 -> 500` VUs across 4 demo boards): **`0` cross-tenant leaks** (`totalLeaks: 0`).

---

## 3. Multi-Worker Cache, Service Worker & Client Isolation

- **Redis Pub/Sub & L1 Consistency (`backend/src/lib/__tests__/cachePubSub.test.ts`: `9/9 passed`; `financeCache.test.ts`: `9/9 passed`):**
  - Multi-worker simulation (`vi.resetModules()` isolating `Worker A` & `Worker B`) confirms `Worker A` invalidations broadcast over `CACHE_INVALIDATE_CHANNEL` and evict `Worker B`'s L1 caches for only the targeted tenant (`school-a`), leaving `school-b` untouched.
  - Redis disconnect/reconnect (`error` -> `ready`) emits `all_flush` across dashboard, finance, and tenant keys.
  - Finance L1 memory TTL capped at `<= 60s` even with `3600s` L2 TTL; `memoryTagIndex` bounded at `<= 1,000` entries; bare tag eviction remains strictly scoped to `t:{schoolId}:`.
  - Concurrent cache misses coalesce via single-flight per tenant without cross-tenant bleed.
  - Graceful fallback when `isRedisAvailable() === false` OR Redis commands reject (`ECONNREFUSED`) serves L1 / origin compute without throwing.
  - *Caveat:* Simulated with `mockRedis`; live multi-instance authenticated cluster Redis remains a staging verification requirement ([RELEASE_BLOCKERS.md](file:///v:/Cascade/2026/Edu_core/docs/engineering/RELEASE_BLOCKERS.md)).
- **Client Runtime & Service Worker (`frontend/src/lib/__tests__/swHygiene.test.ts`: `7/7 passed`; `clientCacheLifecycle.test.ts`: `3/3 passed`):**
  - `queryKeys.ts` scopes cache keys by tenant, actor, role, and `:imp` impersonation suffix.
  - `clientCacheLifecycle.ts` binds effective scope via `useSyncExternalStore`, tracks volatile storage teardown, triggers `CLEAR_AUTH_CACHE`, and wipes offline IndexedDB exam/student queues on logout/switch/expired-session mount.
  - `public/sw.js` refuses caching authenticated HTML, `_rsc=`, non-GET, or `/api/*`, and double-checks `sessionEpoch` & `activeSessionScope` before `cache.put` on permitted offline exam artifacts.

---

## 4. Financial & Rollover Accounting Integrity (`AG-04` + Deadlock Guard)

- **Rollover Non-Destructive Accrual Reversal (`b8e04a9`):**
  - Audited ledger/voucher constraints: `vouchers` & `account_ledger_transactions` restrict cascading deletion (`ON DELETE RESTRICT`), and `vouchers_reversed_voucher_uidx` enforces single reversal per original voucher.
  - [rolloverEngine.ts](file:///v:/Cascade/2026/Edu_core/backend/src/lib/rolloverEngine.ts) stores created accrual vouchers exclusively in `run.idMapJson.rolloverVouchers` (`{ [voucherId]: sourceId }`), linked with [feeAssignmentEngine.ts](file:///v:/Cascade/2026/Edu_core/backend/src/lib/feeAssignmentEngine.ts) (`applyRteStatutoryExemption` & `createdVoucherSink`).
  - Retry idempotency bug fixed (`cloned.idMapJson` -> preserving `run.idMapJson` + `cloned.idMap`) so retried executions never erase tracked `rolloverVouchers`.
  - Rollback leaves unposted/unsettled accruals in audit history with `status = "CANCELLED"` + audit log, reverses eligible `POSTED` accruals via `cancelPostedVoucherInTx` (original `CANCELLED` + counter-balancing `POSTED` `ADJUSTMENT` voucher), recognizes prior rolled-back runs for idempotency, and throws fail-closed `ROLLBACK_BLOCKED` on manual/payroll/vendor/paid/submitted-RTE/bank-reconciled/cheque/foreign vouchers or attendance.
  - Verified on `555c96b` via `wp11RolloverEngine.test.ts` (**6/6**), `wp10VoucherPosting.test.ts` (**6/6**), and real-DB `fullSchoolLifecycleE2E.test.ts` (**2/2**).
- **Parent Feed Concurrency Deadlock Remediation (`4ddf2a3`):**
  - 500-VU load testing initially exposed PostgreSQL `40P01` deadlocks inside `syncParentFeedCards` on `parent_feed_cards` during concurrent `GET /parent/dashboard` requests.
  - Fixed in [feedPersistence.ts](file:///v:/Cascade/2026/Edu_core/backend/src/lib/parentEventEngine/feedPersistence.ts) by acquiring `pg_advisory_xact_lock(hashtext('pfc:' || schoolId || ':' || studentId))` and adding explicit `schoolId` predicates.
  - Verified via `feedPersistence.test.ts` (**1/1**) and post-fix `50–500` VU load test log inspection (**`0` deadlock matches** across 3,562 requests).

---

## 5. Dependency Vulnerability Audit (`REL-AUDIT-007`)

- `node scripts/audit-dependencies.mjs` on `555c96b`:
  - Total advisories: `178` | High/Critical: `72`
  - **Exit Code: `1`** — **1 unapproved critical advisory**: `cross-spawn` (`GHSA-ghv9-86vm-4v8m`, Windows batch-file command injection, upgrade `>= 7.1.0`).
  - `pnpm why -r cross-spawn` confirms `cross-spawn@7.0.6` is present strictly inside tooling `devDependencies` (`vitest` -> `execa`, `eslint@8.57.1`, `eslint-config-next`, `eslint-plugin-schoolmitra`) and is NOT shipped inside Next.js runtime server/client dependencies.
  - Tracked as Release Blocker `RB-01` in [RELEASE_BLOCKERS.md](file:///v:/Cascade/2026/Edu_core/docs/engineering/RELEASE_BLOCKERS.md) rather than adding an unauthorized exception or unapproved package upgrade.
