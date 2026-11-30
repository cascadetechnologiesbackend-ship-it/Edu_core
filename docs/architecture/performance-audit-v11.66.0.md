# EDUCORE Performance Audit & P0 Baseline (`v11.66.0`)

**Branch:** `engineering/global-performance-engine` (from `main` @ `bcdff62`)  
**Date:** 2026-11-30  
**Scope:** Empirical P0 architecture, bundle, SSR, DB query/pool, Redis, and Playwright Core Web Vitals baseline prior to P1–P6 optimizations.

---

## 1. Architecture & Framework Verification (Source of Truth)

| Layer | Verified Technology in Repository | Audit Notes |
| --- | --- | --- |
| Frontend | Next.js `14.2.25` (App Router), React `18.2.0`, Tailwind CSS | 228 `page.tsx`, 13 `layout.tsx`, 18 `loading.tsx`, 49 API route handlers |
| Client Data Cache | `@tanstack/react-query` `^5.28.0` (used selectively in `ParentFeedContainer`, `TeacherFeedContainer`) | No workspace `@trpc/client` or `/api/trpc` usage on frontend (`0` imports) |
| Auth & Session | `next-auth` `5.0.0-beta.31` JWT strategy + synchronous PostgreSQL `users.isActive` & `userRoles` check | Preserved synchronous DB check per security constraint (no Redis session cache) |
| Database | PostgreSQL `16.14` (`schoolmitra_erp`), Drizzle ORM `0.30.10`, `pg` pool (`min=2`, `max=10`) | RLS enabled on `204 / 225` public tables; `withTenant()` sets session GUC + HMAC |
| Cache & Queues | Redis / `ioredis` + BullMQ `5.80.2` | In-process L1 `schoolCache` / `dashboardCache` / `financeCache`; L1 cross-process Pub/Sub invalidation missing |

---

## 2. Static, Security & Test Gate Baseline (`bcdff62`)

| Check | Result | Notes |
| --- | --- | --- |
| `pnpm run type-check` | **PASS** (7/7 packages, `54.432s`) | 0 TypeScript errors |
| `pnpm run audit:unscoped-writes` | **PASS** (90 server action files, `0` findings) | Clean |
| `pnpm run audit:exam-rbac` | **PASS** (10 exam action/route files, `0` errors) | Clean |
| `@schoolmitra/frontend` unit tests | **144 passed files / 1 failed file** (`1311/1312` tests) | Pre-existing failure: `src/components/finance/__tests__/financeKit.test.ts:33` (`DEFAULT_ACCOUNTS_PRIMARY_TABS.length` expected `7`, got `6`) |
| `@schoolmitra/backend` unit/integration tests | **135 passed files / 5 failed files** (`902/908` tests) | Concurrent Vitest file execution against shared local DB caused statement timeout/fixture collisions in `examEnrollments`, `examE2ELifecycleRehearsal`, `examTimetableGenerator`, `fullSchoolLifecycleE2E`, `schoolDataExport`; local `6379` Redis `NOAUTH` errors on BullMQ tests |

---

## 3. Production Build & Bundle Budget Baseline (`NEXT_DIST_DIR=.next-p0`)

Measured with `frontend/scripts/check-bundle-budgets.mjs` against `docs/architecture/bundle-baseline.json` (`2026-10-09`):

- **App Shell (Shared Chunks):** `80.1 KB` gzip / Budget `100 KB` (**PASS**; Next First Load JS shared by all: `88 kB`; Middleware: `82.3 kB`)
- **Pre-existing Budget Failures (`> 170 KB` normal route limit):**
  - `/(admin)/hr/page`: **`228.8 KB`** (`+103.9%` vs `112.2 KB`) — **FAIL**
  - `/(admin)/school/fee-audit/page`: **`186.4 KB`** (`+50.5%` vs `123.9 KB`) — **FAIL**
  - `/(admin)/students/page`: **`170.5 KB`** (`+79.4%` vs `95.1 KB`) — **FAIL**
- **Layout Shell Regressions:**
  - `/layout`: `123.0 KB` → **`166.1 KB`** (`+35.0%`) — eager `ClarityScript`, Google Fonts `<link>`, `PwaManager`
  - `/(admin)/layout`: `115.5 KB` → **`153.6 KB`** (`+33.0%`) — eager `CommandPalette`, `FinanceCommandPalette`, `ExamCommandSearch`, `Sidebar`
  - `/(teacher)/layout`: `102.2 KB` → **`140.4 KB`** (`+37.4%`)
  - `/(parent)/layout`: `102.2 KB` → **`142.7 KB`** (`+39.7%`)
  - `/(accountant)/layout`: **`140.3 KB`**
- **High-Traffic Route Bloat (`WARN`):**
  - `/(admin)/hr/staff/[id]/page`: **`169.1 KB`** (`+68.0%`)
  - `/(admin)/school/import-center/page`: **`167.4 KB`** (`+57.1%`)
  - `/(admin)/admissions/new/page`: **`166.9 KB`** (`+82.3%`)
  - `/(parent)/parent/dashboard/page`: **`164.9 KB`** (`+17.3%`)
  - `/(admin)/school/due-fees/page`: **`154.9 KB`** (`+7.7%`)
  - `/(admin)/school/collect-fees/page`: **`151.2 KB`** (`+6.6%`)
  - `/(teacher)/teacher/dashboard/page`: **`151.0 KB`** (`+62.4%`)
  - `/(student)/student/dashboard/page`: **`144.1 KB`** (`+41.6%`)
  - `/(admin)/academics/page`: **`143.6 KB`** (`+37.6%`)

---

## 4. Playwright Empirical Core Web Vitals & Navigation Baseline

Measured against isolated production server (`next start -p 3099`, `NEXT_DIST_DIR=.next-p0`) using `Oakridge Global Academy [DEMO]` (`24c12901-7efb-4fe8-bbf7-40ef5fbc0d89`, 220 students, `42,745` attendance rows in DB).

### 4.1 Cold Load — Desktop (`1440x900`) & Public

| Role | Route | Status | TTFB | FCP | LCP | CLS | Load | JS Transferred | `dbTxDelta` | `Server-Timing` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Public | `/login` | 200 | 34ms | 572ms | 572ms | 0.0018 | 762ms | 571.7 KB (14 req) | 1 | `auth;dur=2.33` |
| Admin | `/dashboard` | 200 | 86ms | 292ms | 444ms | 0.0001 | 295ms | 661.5 KB (24 req) | **32** | `auth;dur=4.73` |
| Admin | `/students` | 200 | 98ms | 284ms | 544ms | 0.0001 | 532ms | 848.4 KB (30 req) | 5 | `auth;dur=4.21` |
| Admin | `/school/fees-dashboard` | 200 | 157ms | 332ms | 484ms | 0.0001 | 463ms | 745.8 KB (29 req) | 5 | `auth;dur=5.76` |
| Admin | `/school/collect-fees` | 200 | 68ms | 188ms | 276ms | 0.0001 | 262ms | 772.5 KB (30 req) | 7 | `auth;dur=4.80` |
| Admin | `/school/due-fees` | 200 | 83ms | 236ms | 452ms | 0.0001 | 427ms | 784.0 KB (31 req) | 6 (30 on Acc.) | `auth;dur=4.38` |
| Admin | `/attendance` | 200 | 91ms | 228ms | 228ms | 0.0001 | 289ms | 679.1 KB (25 req) | **13** | `auth;dur=4.32` |
| Admin | `/exams/dashboard` | 200 | 120ms | 296ms | 400ms | 0.0001 | 370ms | 690.4 KB (26 req) | **15** | `auth;dur=5.67` |
| Admin | `/academics` | 200 | 90ms | 240ms | 240ms | 0.0001 | 394ms | 757.2 KB (29 req) | **25** | `auth;dur=4.32` |
| Admin | `/admissions` | 200 | 83ms | 216ms | 216ms | 0.0001 | 287ms | 661.7 KB (25 req) | 0 | `auth;dur=4.25` |
| Admin | `/hr` | 200 | 109ms | 244ms | 364ms | 0.0001 | 395ms | **1084.2 KB** (33 req) | **14** | `auth;dur=6.33` |
| Teacher | `/teacher/dashboard` | 200 | 65ms | 168ms | 168ms | 0.0002 | 580ms | 667.8 KB (21 req) | 5 | `auth;dur=4.41` |
| Teacher | `/teacher/classes` | 200 | 80ms | 196ms | 304ms | 0.0002 | 300ms | 692.4 KB (20 req) | 5 | `auth;dur=3.99` |
| Teacher | `/teacher/attendance` | 200 | 94ms | 216ms | 216ms | 0.034 | 273ms | 616.8 KB (20 req) | **13** | `auth;dur=4.45` |
| Teacher | `/teacher/grading` | 200 | 58ms | 156ms | 324ms | 0.0002 | 290ms | 603.5 KB (18 req) | 9 | `auth;dur=4.19` |
| Parent | `/parent/dashboard` | 200 | 64ms | 156ms | 748ms | 0.0002 | 320ms | 764.7 KB (21 req) | **29** | `auth;dur=7.28` |
| Parent | `/parent/fees` | 200 | 49ms | 160ms | 528ms | 0.0002 | 387ms | 600.8 KB (18 req) | 10 | `auth;dur=3.53` |
| Parent | `/parent/messages` | 200 | 60ms | 164ms | 808ms | 0.0002 | 290ms | 610.3 KB (19 req) | 14 | `auth;dur=4.21` |
| Accountant | `/school/due-fees` | 200 | 49ms | 160ms | 348ms | 0.0001 | 347ms | 77.7 KB uncached | **30** | `auth;dur=2.99` |
| Accountant | `/accountant/vouchers` | 200 | **1785ms** | **1948ms** | **2060ms** | 0.0001 | 2029ms | 65.5 KB uncached | **17** | `auth;dur=3.50` |
| Student | `/student/dashboard` | 200 | 161ms | 940ms | **1024ms** | 0.0002 | 994ms | 38.0 KB | 3 | `auth;dur=13.1` |
| Student | `/student/homework` | 200 | 92ms | 216ms | 344ms | 0.0002 | **2635ms** | 248.4 KB | **13** | `auth;dur=2.75` |
| Student | `/student/timetable` | 200 | 67ms | 160ms | 160ms | 0.0002 | 358ms | 58.0 KB | 4 | `auth;dur=3.09` |
| Student | `/student/marks` | 200 | 74ms | 168ms | 320ms | 0.0002 | 304ms | 45.1 KB | 5 | `auth;dur=3.24` |

### 4.2 Cold Load — Mobile Emulation (`390x844`, 4x CPU Throttle)

| Role | Route | TTFB | FCP | LCP | CLS | Load | `dbTxDelta` |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Public | `/login` | 28ms | 888ms | 888ms | 0.0389 | 1181ms | 5 |
| Teacher | `/teacher/dashboard` | 65ms | 468ms | **1284ms** | 0.0008 | 1248ms | **23** |
| Parent | `/parent/dashboard` | 77ms | 420ms | **1416ms** | 0.0007 | 1124ms | **27** |
| Student | `/student/dashboard` | 112ms | 472ms | 472ms | 0.0010 | 731ms | 4 |

### 4.3 Warm SPA Navigation (Link Click Sequence)

| Role | Target | Nav Latency | Automatic `_rsc` Calls / Burst | Full Reloads |
| --- | --- | --- | --- | --- |
| Admin | `/students` | 254ms | 5 (`26.7 KB`) | 0 |
| Admin | `/school/fees-dashboard` | 286ms | **10** (`23.2 KB`) | 0 |
| Admin | `/school/collect-fees` | 221ms | 2 (`6.0 KB`) | 0 |
| Admin | `/attendance` | 213ms | 3 | 0 |
| Admin | `/exams` | **538ms** | **9** | 0 |
| Admin | `/academics` | **395ms** | **12 (`184.0 KB`)** | 0 |
| Admin | `/admissions` | 209ms | 2 (`12.9 KB`) | 0 |
| Admin | `/dashboard` | 74ms | 1 | 0 |
| Teacher | `/teacher/classes` | 342ms | 1 (`16.5 KB`) | 0 |
| Teacher | `/teacher/dashboard` | **538ms** | 1 | 0 |

---

## 5. Database, Redis & Runtime Findings

1. **PgPool & Concurrency (`5444`)**: `dbTxDelta` reaches **25–32 PostgreSQL transactions** on a single cold `/dashboard`, `/parent/dashboard`, `/school/due-fees`, or `/academics` render due to nested auth/school lookups and non-batched SSR queries. Under `capacity-probe-10-users.mjs`, 200 tiny `withTenant` queries execute in `341.71ms` (`p95=25.12ms`), masking real SSR fan-out saturation.
2. **Postgres Query Plans & Table Scans**:
   - `student_attendance` (`42,745` rows, `26 MB`), `mark_entries` (`1,933`), `report_cards` (`1,261`), `fee_payments` (`803`, `seq_scan=7,411`), and `user_roles` (`2,331`, `seq_scan=3,714`) accumulate high sequential scan counts.
   - `students` (`2,575` rows, 14 indexes) still Seq-Scans `494` shared blocks for `students_active_count` / `students_list_page_1`.
   - `pg` emits `DeprecationWarning: Calling client.query() when the client is already executing a query is deprecated` during parallelized Drizzle queries inside a single transaction.
3. **Redis Local Port Collision & Fallback**: On this host, `whatsapp-redis-1` holds `0.0.0.0:6379` with AUTH while `schoolmitra_redis` (`989.21K`, `8` BullMQ keys) has no published host port, causing `NOAUTH Authentication required` during builds/tests. `dashboardCache.ts` and `financeCache.ts` currently lack Redis Pub/Sub cross-process L1 invalidation and single-flight coalescing.
4. **Runtime Deficiencies Discovered in P0 Probe**:
   - **Student login redirect loop:** Credentials sign-in as `student@demo.schoolos.io` bounced `307 /parent/dashboard -> /dashboard -> /parent/dashboard` (`ERR_TOO_MANY_REDIRECTS`).
   - **Unbounded eager Next `<Link>` prefetching:** Navigating `/academics` and `/school/fees-dashboard` fired `10–12` concurrent `_rsc` fetches (`184 KB` burst) instead of bounded priority prefetching.
   - **Telemetry flush rate-limiting & stale version:** `WebVitalsReporter` triggered `/api/telemetry/vitals` IP rate limits after ~15 page loads and logged stale `appVersion: "11.39.0"`.
   - **MinIO localhost guard in `next start`:** Server logs recorded `FATAL: Production storage configured with insecure localhost/MinIO endpoint` when rendering finance pages with local `.env`.

---

## 6. P0 Observability Changes Landed

- [`backend/src/lib/webVitals.ts`](../../backend/src/lib/webVitals.ts) & [`frontend/src/lib/webVitals.ts`](../../frontend/src/lib/webVitals.ts): Added `normalizeTelemetryRoute()` (UUID/numeric path parameterization per DPDP), extended schema metrics (`NAV_COLD`, `NAV_WARM`, `HYDRATION_ERROR`), and added device-tier metric bucketing.
- [`frontend/scripts/check-bundle-budgets.mjs`](../../frontend/scripts/check-bundle-budgets.mjs): Honored `NEXT_DIST_DIR` env var for isolated production build verification without clobbering dev `.next`.
- [`frontend/src/app/api/telemetry/vitals/route.ts`](../../frontend/src/app/api/telemetry/vitals/route.ts): Forwarded `deviceTier` into normalized route aggregation while keeping strict zero-PII enforcement.
- [`frontend/src/lib/serverTiming.ts`](../../frontend/src/lib/serverTiming.ts): Extended `TimingRecord` and `recordRouteTiming()` with `cacheHit`, `cacheMiss`, and `queryCount` tracking.
- [`frontend/src/components/telemetry/WebVitalsReporter.tsx`](../../frontend/src/components/telemetry/WebVitalsReporter.tsx): Added SPA client navigation transition timing (`NAV_COLD` vs `NAV_WARM`) and runtime hydration error capture.
- Tests added in [`backend/src/lib/__tests__/webVitalsInp.test.ts`](../../backend/src/lib/__tests__/webVitalsInp.test.ts) and [`frontend/src/lib/__tests__/serverTiming.test.ts`](../../frontend/src/lib/__tests__/serverTiming.test.ts).
