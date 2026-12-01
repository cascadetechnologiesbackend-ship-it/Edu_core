# EDUCORE Release Blockers & Staging Sign-Off Conditions

**Release Classification:** **B. CONDITIONALLY READY**  
**Branch / Verified Code HEAD:** `engineering/global-performance-engine` @ `555c96b`  
**Audit Date:** `2026-12-01`

No unresolved P0/P1 application logic, authorization, RLS, cache isolation, dependency-audit, or accounting rollback defects remain. Code-side CI blockers (`RB-01`) are closed; production release cutover remains gated on the four staging/operational items (`RB-02`–`RB-05`) below:

---

## 1. Resolved Pre-Push Gate & Remaining Staging Blockers

| ID | Category | Observed Evidence | Status / Required Action Before Production Cutover |
|---|---|---|---|
| **RB-01** | **CI Supply-Chain Security Gate (`REL-AUDIT-007`)** | `cross-spawn@7.0.6` (`GHSA-ghv9-86vm-4v8m`, Windows batch command injection) previously failed `node scripts/audit-dependencies.mjs` (`exit 1`). Added `"pnpm": { "overrides": { "cross-spawn": "^7.1.0" } }` in [package.json](file:///v:/Cascade/2026/Edu_core/package.json), upgrading [pnpm-lock.yaml](file:///v:/Cascade/2026/Edu_core/pnpm-lock.yaml) cleanly to `cross-spawn@7.1.2` (Node 20 compatible). | **RESOLVED** — `pnpm install --frozen-lockfile` (`exit 0`) and `node scripts/audit-dependencies.mjs` (`PASSED`, 71/71 matched exceptions, `exit 0`). |
| **RB-02** | **Authenticated Multi-Instance Redis / Valkey Cluster** | Local host `localhost:6379` runs `whatsapp-redis-1` rejecting unauthenticated commands (`NOAUTH Authentication required`), causing `/api/health` to report `redis: "degraded"` locally. Cross-worker Pub/Sub L1 invalidation (`all_flush`, `dashboard`, `finance`, `tenant_key`), reconnect flushing, and `ECONNREFUSED` fallback are verified under `MockRedis` (`cachePubSub.test.ts` `9/9`, `financeCache.test.ts` `9/9`), not against live multi-worker Redis. | Provision authenticated staging Redis/Valkey (`REDIS_URL`), verify `WORKER` + `WEB` multi-replica Pub/Sub invalidation propagation (`CACHE_INVALIDATE_CHANNEL`), disconnect/reconnect `all_flush`, and confirm `/api/health` reports `redis: "ok"`. |
| **RB-03** | **External PgBouncer (`:6432`/`-pooler`) & Horizontal Pool Sizing** | Transaction-mode RLS safety is verified at DB/Vitest level (`pgBouncerTransactionRls.test.ts` `3/3`), and single-process benchmarks hold `0` 5xx through `300` VUs (`29.92 RPS`). At `500` concurrent VUs on 1 Node process with `DATABASE_POOL_MAX=10` and no PgBouncer/Redis, `pg-pool` acquisition timeouts produced `59` HTTP `500`s and `12` fail-closed `/login` redirects (`3.87%` error rate). | Run staging load test against live external PgBouncer (`:6432` or `-pooler`), validate multi-worker replicas + `DATABASE_POOL_MAX` tuning (`>= 25` with PgBouncer) under `500+` VU bursts (`< 0.5%` 5xx, zero fail-closed drops), and verify zero cross-transaction role/tenant state leaks. |
| **RB-04** | **Production Storage & Secret Configuration (`NODE_ENV=production`)** | Local `.env` sets `MINIO_ENDPOINT=http://localhost:9000`, causing `@/lib/storage` to fail closed with `FATAL: Production storage configured with insecure localhost/MinIO endpoint` (`500` on `/super-admin/profile?_rsc=tfb71` under local `next start`). | Configure production HTTPS S3/R2 bucket endpoint, 32+ char `AUTH_SECRET`, `IMPERSONATION_SECRET`, `DATABASE_TENANT_HMAC_KEY`, `ENCRYPTION_KEY`, and verify non-owner `schoolmitra_app` DB grants (`db:migrate` + `db:bootstrap-app-role`) + live `/super-admin/profile` & S3 presigned URL flows in staging. |
| **RB-05** | **CI Seeded Chromium E2E Pipeline Execution** | Live multi-viewport UI, CWV, and impersonation guards passed via `verify-ui-cwv.mjs` against demo/superadmin DB rows (`21/21` HTTP 200), while repo `frontend/e2e/*.spec.ts` files target `http://localhost:3002`, CI `db:seed` / `db:seed-test-admin` accounts, and CI Playwright setup. | Run full `.github/workflows/ci.yml` Playwright E2E stage (`p3-rbac-drill.spec.ts`, `multitenancy.spec.ts`, `finance-flows.spec.ts`, `superadmin-impersonation.spec.ts`) in clean CI PostgreSQL (`schoolmitra_app_login`) and confirm `0` failures. |

---

## 2. Operational & Post-Release Technical Debt Notes (Non-Blocking)

1. **Legacy Single-`tx` `Promise.all` Backlog (`AG-07` Ratchet Protected):** `156` historical sites across `87` files remain baselined in [tx-concurrency-baseline.json](file:///v:/Cascade/2026/Edu_core/scripts/tx-concurrency-baseline.json) (all high-risk paths identified in P0–P6/R0–R5 were fixed). `pnpm run audit:tx-concurrency` blocks any regression in CI; prioritize sequentializing the remaining `47` `P1-WRITE-OR-FINANCE` sites (fee collection, bank reconciliation, cheque/petty cash, import/export, SDMS reconciliation) in a dedicated cleanup sprint.
2. **Telemetry Rate Limiter Behavior Under Synthetic Scans:** `POST /api/telemetry/vitals` limits bursts at `30 batches/min/IP` (`HTTP 429`). This is intentional DoS protection and worked cleanly during dense single-IP Playwright navigation, but multi-tenant behind-NAT schools sharing one egress IPv4 may warrant raising per-IP ceiling or keying by `(schoolId, userId)` when authenticated.
