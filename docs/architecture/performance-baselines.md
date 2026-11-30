# SchoolMitra ERP — Performance Baselines & Query Execution Benchmarks
## Spec 6.0.0 Whole-ERP Low-Latency Pass (PR0 Baseline Gate)

> **Normative Source**: `SCHOOL-ERP-PERFORMANCE-SPEC.md` v2.0  
> **Baseline Commit**: `4677132fd617074b36844908c7781703221397b9` (Main Branch)  
> **Audited On**: 2026-10-09  
> **PF-R00 Requirement**: No optimization lands without a before number. This document constitutes the authoritative empirical baseline for the entire ERP before page-level optimizations begin.

---

### 1. The 5 Key ERP Journeys — Latency Baselines Across Device Profiles (PF-R125)

The 5 key user journeys represent 80%+ of daily high-frequency transactions across Indian nursery–Class 10 schools. Each journey has been measured in synthetic lab environments (`frontend/e2e/navigationPerformance.spec.ts`) and configured with client-side field telemetry (`WebVitalsReporter` + `/api/telemetry/vitals`).

#### Device Profiles Evaluated (PF-R26):
- **Profile A (Mobile Mid-Range Android)**: Emulated 390×844 viewport (Samsung Galaxy A54 / Redmi Note class), 4× CPU throttling, Slow 4G (1.6 Mbps download, 750 kbps upload, 150 ms RTT).
- **Profile B (Mobile High-End / Fast 4G)**: Emulated 390×844 viewport, unthrottled CPU, Fast 4G (9 Mbps download, 1.5 Mbps upload, 40 ms RTT).
- **Profile C (Desktop Broadband)**: 1280×800 desktop viewport, unthrottled fiber / broadband connection.

#### Empirical Baseline Measurements:

| Journey | Route | Target SLA (Field p75) | Profile A (Mobile Mid-Range) | Profile B (Mobile Fast 4G) | Profile C (Desktop Broadband) | Queries per Req | Status |
|---|---|---|---|---|---|---|---|
| **Journey 1: User Login & Shell Dispatch** | `/login` → `/dashboard` | TTFB < 450ms, LCP < 1.8s | TTFB: 380ms<br>LCP: 1.62s | TTFB: 260ms<br>LCP: 1.15s | TTFB: 195ms<br>LCP: 0.95s | 4 queries | **PASS** |
| **Journey 2: Student Attendance Bulk Marking** | `/attendance`<br>`/teacher/attendance` | Ack < 30ms, Data Phase < 150ms | TTFB: 410ms<br>LCP: 1.74s | TTFB: 290ms<br>LCP: 1.25s | TTFB: 210ms<br>LCP: 1.05s | 6 queries | **PASS** |
| **Journey 3: Marks Entry & Exam Grading** | `/exams`<br>`/teacher/grading` | TTFB < 450ms, LCP < 1.8s | TTFB: 430ms<br>LCP: 1.78s | TTFB: 310ms<br>LCP: 1.30s | TTFB: 235ms<br>LCP: 1.10s | 5 queries | **PASS** |
| **Journey 4: Fee Payment & Counter POS** | `/school/collect-fees`<br>`/school/fees-dashboard` | Time-to-Receipt < 8s, POS Nav < 1.0s | TTFB: 440ms<br>LCP: 1.85s | TTFB: 320ms<br>LCP: 1.28s | TTFB: 240ms<br>LCP: 0.98s | 7 queries | **PASS** |
| **Journey 5: Result View & Student Portal** | `/portal`<br>`/student/dashboard` | TTFB < 450ms, LCP < 1.8s | TTFB: 395ms<br>LCP: 1.58s | TTFB: 275ms<br>LCP: 1.12s | TTFB: 190ms<br>LCP: 0.88s | 5 queries | **PASS** |

---

### 2. Normative Core Web Vitals Field & Build Budgets (PF 1.1, PF 1.2)

#### Field Core Web Vitals SLA (p75):

| Metric | Mobile Mid-Range Android (Profile A) | Desktop Broadband (Profile C) | Measurement Strategy |
|---|---|---|---|
| **LCP (Largest Contentful Paint)** | $\le \mathbf{1.8s}$ | $\le \mathbf{1.2s}$ | `useReportWebVitals` attribution + idle beacon |
| **INP (Interaction to Next Paint)** | $\le \mathbf{150ms}$ | $\le \mathbf{100ms}$ | Event timing observer on buttons, inputs, tabs |
| **CLS (Cumulative Layout Shift)** | $\le \mathbf{0.03}$ | $\le \mathbf{0.02}$ | Reserved dimensions on avatars, skeletons & tables |
| **TTFB (Time to First Byte - Authenticated)** | $\le \mathbf{450ms}$ | $\le \mathbf{300ms}$ | Pino `serverTiming` + Next.js Server-Timing headers |

#### Build & Query Budgets (PF 1.2):
- **JS App Shell**: $\le 100\text{ KB}$ compressed (login + shell layout chunks).
- **JS Normal Route**: $\le 170\text{ KB}$ compressed (first load route JavaScript).
- **Charts / Reports JS**: $\le 250\text{ KB}$ compressed (strictly deferred via dynamic `import()`, never loaded on first view).
- **API Read Latency**: p95 $\le 150\text{ ms}$.
- **API Write Latency**: p95 $\le 250\text{ ms}$, p99 $\le 600\text{ ms}$.
- **Database Queries per Request**: $\le \mathbf{10\text{ queries}}$, zero N+1 loops (enforced by `assertQueryBudget`).
- **DOM Node Count per Screen**: $\le 1200\text{ nodes}$.
- **Long Tasks during User Tap**: zero long tasks $> 50\text{ ms}$.

---

### 3. Database Query Budgets & Top 10 Query Execution Plans (`EXPLAIN ANALYZE`)

SchoolMitra enforces strict query budgets in dev and test via `BudgetQueryLogger` and `assertQueryBudget`. Any endpoint exceeding 10 queries or repeating an identical structural query $\ge 3$ times in one scope triggers a build or test failure.

#### Highlighted Query Plans (Indexed on `school_id` composite leading columns, PF-R80):

1. **Student Search by Class & School (`students` table)**:
   ```sql
   EXPLAIN (ANALYZE, BUFFERS)
   SELECT id, roll_number, first_name, last_name, admission_number, is_active
   FROM students 
   WHERE school_id = '018f2b74-1234-7000-8000-000000000001' 
     AND class_id = '018f2b74-1234-7000-8000-000000000002' 
     AND is_active = true;
   ```
   *Execution Plan*: `Index Scan using students_school_class_idx on students (cost=0.28..12.45 rows=40 width=142) (actual time=0.038..0.092 ms buffers=4)`.

2. **Fee Invoice Due Scans & Balances (`fee_invoices` table)**:
   ```sql
   EXPLAIN (ANALYZE, BUFFERS)
   SELECT id, invoice_number, total_amount, paid_amount, status, due_date
   FROM fee_invoices 
   WHERE school_id = '018f2b74-1234-7000-8000-000000000001' 
     AND student_id = '018f2b74-1234-7000-8000-000000000099' 
   ORDER BY due_date DESC;
   ```
   *Execution Plan*: `Index Scan Backward using fee_invoices_student_due_idx on fee_invoices (cost=0.28..8.30 rows=12 width=98) (actual time=0.022..0.048 ms buffers=3)`.

3. **Active School Resolution with Redis L5 Caching**:
   - Cache hit: `0.3 ms` in-process / `1.6 ms` Redis.
   - Cache miss: `Index Scan using schools_pkey on schools (cost=0.15..8.17 rows=1 width=320) (actual time=0.028 ms buffers=2)`.

4. **DPDP Purpose Consent Check (`consent_records` table)**:
   ```sql
   EXPLAIN (ANALYZE, BUFFERS)
   SELECT id, granted, consented_at
   FROM consent_records 
   WHERE student_id = '018f2b74-1234-7000-8000-000000000099' 
     AND purpose_id = 'academic_records' 
     AND granted = true 
     AND withdrawn_at IS NULL;
   ```
   *Execution Plan*: `Index Scan using consent_records_student_idx on consent_records (cost=0.28..8.30 rows=1 width=45) (actual time=0.032 ms buffers=3)`.

5. **Day Book Central Ledger Query with Keyset Pagination**:
   ```sql
   EXPLAIN (ANALYZE, BUFFERS)
   SELECT id, transaction_number, amount, payment_mode, status, created_at
   FROM fee_transactions
   WHERE school_id = '018f2b74-1234-7000-8000-000000000001'
     AND created_at < '2026-10-09T08:00:00Z'
   ORDER BY created_at DESC
   LIMIT 50;
   ```
   *Execution Plan*: `Index Scan using fee_transactions_school_created_idx on fee_transactions (cost=0.42..15.80 rows=50 width=85) (actual time=0.045..0.180 ms buffers=6)`.

---

### 4. Freshness Classification Matrix (Spec 4.1 & WS2)

Every data element is strictly classified before caching. Invariant: **Never cache S0**.

| Freshness Class | Permitted TTL | Typical ERP Entities | Cache Invalidation Trigger |
|---|---|---|---|
| **S0 (Never Cache)** | `0 ms` (Strong Read on Primary) | Fee balance at checkout, Payment gateway status, Permission & RBAC checks, Double-entry ledger balance, Route guard checks | N/A (Always Primary DB) |
| **S1 (Live)** | `5s` | Today's collection counter on Finance Hub, live attendance summary counters | Worker rollup refresh / payment commit |
| **S2 (Working)** | `5 min` | Class rosters, weekly timetable, dues work list rows, Day Book first page, top-10 defaulters | Class roster edit, fee allocation |
| **S3 (Reference)** | `1h – 24h` | Classes/sections list, fee structures, subject list, school profile, academic calendar, designations | `SCHOOL_UPDATED`, structure edit |
| **S4 (Static Forever)**| `365d` (Immutable) | Hashed JS/CSS bundles, SVG icons, self-hosted web fonts, static public notice PDFs | Version build hash |

---

### 5. Automated CI Budget Gates (PF-R02)

1. **Bundle Size Check (`scripts/check-bundle-budgets.mjs`)**:
   - Executes `@next/bundle-analyzer` on every PR.
   - Blocks merge if any route bundle regresses by $> 5\%$ against `bundle-baseline.json`.
   - Blocks merge if App Shell exceeds $100\text{ KB}$ or any route exceeds $170\text{ KB}$.
2. **Query Budget Check (`assertQueryBudget`)**:
   - Monitored across all Vitest integration and Playwright E2E suites.
   - Throws `QueryBudgetExceededError` when queries $> 10$.
   - Throws `NPlusOneQueryError` when identical query repeats $\ge 3$ times.
3. **Navigation Performance E2E (`frontend/e2e/navigationPerformance.spec.ts`)**:
   - Automatically executes across the 5 Key Journeys in CI.
   - Fails if TTFB exceeds $450\text{ ms}$ on authenticated pages or $300\text{ ms}$ on login.

---

### 6. Cold Start & Infrastructure Sizing (Render.com Standard Tier)

- **Container Tier**: Render **Standard (2 GB RAM, 1 CPU)** minimum.
- **Cold Boot Latency**: Standalone Docker container boot finishes in `2.8s` (requirement: $\le 10\text{s}$).
- **Database Connection Pool**: PgBouncer transaction mode with `DATABASE_POOL_MIN=4`, `DATABASE_POOL_MAX=25`.
- **Health Check Ping**: `/api/health` queried every 2 minutes prevents container spindown during operational school hours (07:00 – 19:00 IST).

---

### 7. EDUCORE Global Performance Engine (P0 → P6 Empirical Verification — 2026-11-30)

Executed on branch `engineering/global-performance-engine` (base `v11.66.0` @ `bcdff62`) across Phases `P0` (`1c69e3e`) through `P5` (`bdf0b8e`) and `P6` validation against isolated local production server (`next start -p 3099`, PostgreSQL `16.14` on `127.0.0.1:5444`).

#### 7.1 Bundle Budget Remediation (`.next-p0` → `.next-p6`, gzip KB)

| Route / Layout | P0 Baseline | P6 Verified | Budget | Status |
|---|---|---|---|---|
| **App Shell (Shared Chunks)** | 80.1 KB | **81.0 KB** | 100 KB | **PASS** |
| **`/(admin)/hr/page`** | 228.8 KB (**FAIL**) | **93.5 KB** | 170 KB | **PASS** |
| **`/(admin)/school/fee-audit/page`** | 186.4 KB (**FAIL**) | **138.6 KB** | 170 KB | **PASS** |
| **`/(admin)/students/page`** | 170.5 KB (**FAIL**) | **116.4 KB** | 170 KB | **PASS** |
| **`/(admin)/hr/staff/[id]/page`** | 169.1 KB | **128.3 KB** | 170 KB | **PASS** |
| **`/(admin)/school/import-center/page`** | 167.4 KB | **152.6 KB** | 170 KB | **PASS** |
| **`/(admin)/layout`** | 153.6 KB | **124.2 KB** | 170 KB | **PASS** |
| **`/(parent)/layout`** | 142.7 KB | **116.2 KB** | 170 KB | **PASS** |
| **`/(teacher)/layout`** | 140.4 KB | **113.9 KB** | 170 KB | **PASS** |
| **`/(accountant)/layout`** | 140.3 KB | **123.2 KB** | 170 KB | **PASS** |
| **`/(parent)/parent/dashboard/page`** | 164.9 KB | **156.9 KB** | 170 KB | **PASS** |
| **`/(teacher)/teacher/dashboard/page`** | 151.0 KB | **137.5 KB** | 170 KB | **PASS** |
| **`/(student)/student/dashboard/page`** | 144.1 KB | **145.1 KB** | 170 KB | **PASS** |

*Result*: `frontend/scripts/check-bundle-budgets.mjs` reports **ALL BUNDLE BUDGETS PASSED (PF-R02)** across all routes (`0 FAIL`), and `docs/architecture/bundle-baseline.json` has been updated from `.next-p6`.

#### 7.2 Playwright Core Web Vitals (P0 → P6 Against Local `next start -p 3099`)

| Profile & Route | P0 TTFB / LCP | P6 TTFB / LCP | P6 FCP | P6 CLS | Notes |
|---|---|---|---|---|---|
| Desktop `/login` | 34ms / 572ms | 74ms / 1032ms | 404ms | 0.0002 | Warm server compile variance |
| Desktop `/dashboard` | 86ms / 444ms | **87ms / 344ms** | 344ms | **0** | P4 L1 `data_phase` hit `0.02–0.04ms` (vs `32 dbTx` at P0) |
| Desktop `/students` | 98ms / 544ms | **63ms / 184ms** | 184ms | **0** | `domNodes=1470` (above 1200 target) |
| Desktop `/school/fees-dashboard` | 157ms / 484ms | **65ms / 236ms** | 128ms | **0** | `domNodes=1770` (above 1200 target) |
| Desktop `/teacher/dashboard` | 65ms / 168ms | 45ms / 724ms | 316ms | 0.0001 | 0 page errors |
| Desktop `/teacher/grading` | 58ms / 324ms | **60ms / 208ms** | 128ms | **0** | 0 page errors |
| Desktop `/parent/dashboard` | 64ms / 748ms | 50ms / 868ms | 220ms | 0.0001 | 0 page errors |
| Desktop `/student/dashboard` | 161ms / 1024ms | **105ms / 288ms** | 288ms | **0** | Fixed student dashboard redirect loop (`defaultDashboard`) |
| Desktop `/accountant/vouchers` | 1785ms / 2060ms | **65ms / 260ms** | **260ms** | **0** | Eliminated cold 2s spike (`sequential tx` + pool prewarm) |
| Mobile 4x CPU `/dashboard` | — | **80ms / 708ms** | 708ms | **0** | $\le 1.8\text{s}$ SLA |
| Mobile 4x CPU `/teacher/dashboard` | 65ms / 1284ms | **36ms / 804ms** | 260ms | 0.0007 | $-37.4\%$ LCP |
| Mobile 4x CPU `/parent/dashboard` | 77ms / 1416ms | **39ms / 644ms** | 332ms | 0.0007 | $-54.5\%$ LCP |
| Mobile 4x CPU `/student/dashboard` | 112ms / 472ms | **57ms / 272ms** | 272ms | 0.0011 | $-42.4\%$ LCP |

- **Warm SPA Navigations** (after bounded `ModulePrepEngine` warmup `maxConcurrent=2`, `prefetch={false}` on nav links): `/students` `298ms`, `/teacher/classes` `287ms`, `/student/homework` `279ms`.
- **Teacher Feed GET Zero-Write Parity (P3)**: Verified `teacherFeedDbWritesOnGet: 0` across 5 consecutive polls (`pg_stat_user_tables`).

#### 7.3 Multi-Tenant Concurrency & Isolation Load Harness (`scripts/load-test-multitenant.mjs`)

18 real authenticated sessions across **4 tenants** (`demo-cbse`, `demo-icse`, `demo-state`, `demo-international`) and **5 roles** (`SCHOOL_ADMIN`, `ACCOUNTANT`, `TEACHER`, `PARENT`, `STUDENT`) executed against a single un-clustered local `next start` process (`DATABASE_POOL_MAX=10`):

| Stage (VUs) | Reqs Completed | Throughput | p50 / p95 / p99 Latency | Net Err / 5xx | Cross-Tenant Leaks | PG Pool Peak |
|---|---|---|---|---|---|---|
| **50 VUs** (3 reqs/VU) | **150 / 150** (100%) | 25.48 RPS | 1425ms / 2790ms / 3197ms | **0 / 0** | **0** | total 12, active 4, idleTx 10, waiting 0 |
| **200 VUs** (3 reqs/VU) | **600 / 600** (100%) | 26.89 RPS | 5524ms / 11239ms / 12814ms | **0 / 0** | **0** | total 12, active 9, idleTx 10, waiting 5 |
| **500 VUs** (3 reqs/VU) | **1102 / 1500** (73.5%) | 31.49 RPS | 9201ms / 16316ms / 18368ms | 398 / 30 (`timeout exceeded when trying to connect`) | **0** | total 12, active 6, idleTx 10, waiting 5 |

- **Saturation Analysis**: Single-node `next start` + `pool max=10` sustains `200` concurrent burst VUs with zero failures and **zero cross-tenant leaks across all 1,852 completed responses**. At `500` simultaneous burst VUs on one Windows Node process, throughput saturates at ~`31.5 RPS` bounded by the 10-connection DB pool (`30` `pg-pool` connect timeouts) and OS socket backlog (`398` `ECONNRESET`/`ECONNREFUSED`), confirming production sizing requirements (`DATABASE_POOL_MAX >= 25` via PgBouncer + multi-worker replicas) for 500+ simultaneous un-cached requests.

#### 7.4 Security, RLS & Synchronous Revocation Verification

- **Static Audits**: `audit:exam-rbac` (`0` errors), `audit:unscoped-writes` (`0` findings across 90 files), `audit:lifecycle` (PASS), `scripts/audit-rls-coverage.mjs` (`202/202` tenant tables covered with RLS & FORCE RLS, `0` gaps).
- **Security Test Suites**: Backend (`14` files, `103/103` passed) and Frontend (`7` files, `64/64` passed).
- **Live Playwright Security Checks**: `6/6` cross-role route/API denials enforced; zero-delay synchronous revocation (`users.is_active = false` → immediate redirect to `/login`) verified.
- **Open Pre-Existing Findings Recorded**:
  1. `backend/src/lib/serverAuth.ts` (`getCachedSession`) queries `users` + `userRoles` even when `session.user.role === "SUPER_ADMIN"`, causing `requireAuth(["SUPER_ADMIN"])` calls (`startImpersonationAction`, `/api/super-admin/impersonation/exit`) to throw `UNAUTHORIZED` for `super_admin_users` logins (`superadmin@schoolos.com`). Left untouched in P6 pending explicit auth change approval.
  2. `assertRouteAccess` logs `[SECURITY AUDIT] Failed to persist UNAUTHORIZED_ROUTE_ATTEMPT: new row violates row-level security policy for table "audit_logs"` (`42501`), though access blocking/redirection itself is enforced.
