# EDUCORE Performance, Bundle, Database & Capacity Report

**Verified Branch / Commit:** `engineering/global-performance-engine` @ `555c96b` (base `v11.66.0` `bcdff62`)  
**Measurement Environment:** Isolated local production server (`NODE_ENV=production`, `NEXT_DIST_DIR=.next-verify`, `http://127.0.0.1:3099`), PostgreSQL 16 local (`127.0.0.1:5444`, `DATABASE_POOL_MAX=10`, no external PgBouncer), Redis degraded (`NOAUTH` on `localhost:6379`, exercising graceful L1/origin fallback path).

---

## 1. Next.js Production Bundle Budgets (`PF-R02`)

Executed directly on frozen HEAD `555c96b` (`pnpm exec next build` + `node scripts/check-bundle-budgets.mjs`):

- **Result:** `ALL BUNDLE BUDGETS PASSED (PF-R02)` (`exit 0`)
- **App Shell (Shared Chunks):** `81.0 KB` gzip / `100 KB` budget (**PASS**)

| Route | Gzip (KB) | Budget (KB) | Baseline (KB) | Diff | Status |
|---|---|---|---|---|---|
| `/layout` | `167.8` | `170` | `169.8` | `-1.1%` | **PASS** |
| `/(admin)/layout` | `124.8` | `170` | `124.2` | `+0.5%` | **PASS** |
| `/(super-admin)/layout` | `111.0` | `170` | `111.2` | `-0.1%` | **PASS** |
| `/(super-admin)/super-admin/audit/page` | `98.6` | `170` | `98.6` | `+0.0%` | **PASS** |
| `/(super-admin)/super-admin/dpdp/page` | `94.0` | `170` | `94.0` | `+0.0%` | **PASS** |
| `/(super-admin)/super-admin/schools/page` | `123.4` | `170` | `122.9` | `+0.5%` | **PASS** |
| `/(admin)/hr/page` | `93.5` | `170` | `93.5` | `+0.0%` | **PASS** |
| `/(admin)/students/page` | `116.3` | `170` | `116.4` | `-0.0%` | **PASS** |
| `/(admin)/school/fees-dashboard/page` | `149.7` | `170` | `149.8` | `-0.1%` | **PASS** |
| `/(admin)/school/collect-fees/page` | `149.9` | `170` | `149.9` | `+0.0%` | **PASS** |
| `/(teacher)/teacher/dashboard/page` | `137.9` | `170` | `137.5` | `+0.2%` | **PASS** |
| `/(parent)/parent/dashboard/page` | `157.2` | `170` | `156.9` | `+0.2%` | **PASS** |
| `/(student)/student/dashboard/page` | `145.1` | `170` | `145.1` | `+0.0%` | **PASS** |

---

## 2. Multi-Viewport Playwright UI & Core Web Vitals (`555c96b`)

Measured with headless Chromium across Desktop (`1440×900`), Tablet (`768×1024`), and Mobile (`390×844`) against isolated `next start` (`http://127.0.0.1:3099`):

- **Summary (`21` route×viewport checks):** `21/21` HTTP `200` on expected destination path, `0` uncaught `pageerror`s, `0px` horizontal overflow across all 21 checks.
- **Warm RSC Client Navigation (`/dashboard` -> `/hr`):** **`126 ms`**
- **Single Responsive Table (`AG-09` `/super-admin/audit`):** `1` `<table>` rendered across desktop/tablet/mobile (`hiddenMdCardLists: 0` on desktop & tablet; on mobile `div.md:hidden` matches only the global app-shell mobile drawer, zero duplicated audit card DOM).
- **Console / Network Caveats Observed:**
  - `42` HTTP `429` (`Too Many Requests`) console entries occurred strictly because `/api/telemetry/vitals` enforces a `30 batches/min/IP` rate limit and all 21 Playwright navigations ran sequentially from `127.0.0.1`.
  - `1` HTTP `500` occurred on background `<Link>` RSC prefetch to `/super-admin/profile?_rsc=tfb71` triggered by local `.env` `MINIO_ENDPOINT=http://localhost:9000` hitting the intentional production storage fail-closed check ([RELEASE_BLOCKERS.md](file:///v:/Cascade/2026/Edu_core/docs/engineering/RELEASE_BLOCKERS.md)).

| Route | Viewport | Status | TTFB (ms) | LCP (ms) | CLS | INP (ms) | Settle (ms) | Overflow |
|---|---|---|---|---|---|---|---|---|
| `/super-admin/audit` | desktop / tablet / mobile | `200` | `130` / `141` / `114` | `256` / `268` / `260` | `0` / `0` / `0` | `16` / `n/a` / `40` | `923` / `923` / `869` | `0px` |
| `/super-admin/dpdp` | desktop / tablet / mobile | `200` | `374` / `441` / `522` | `744` / `760` / `812` | `0` / `0` / `0` | `24` / `24` / `32` | `1496` / `1461` / `1512` | `0px` |
| `/dashboard` | desktop / tablet / mobile | `200` | `64` / `66` / `55` | `400` / `380` / `236` | `0.0001` / `0` / `0` | `32` / `40` / `n/a` | `937` / `919` / `923` | `0px` |
| `/hr` | desktop / tablet / mobile | `200` | `62` / `49` / `64` | `332` / `276` / `256` | `0.0001` / `0` / `0` | `16` / `24` / `n/a` | `876` / `832` / `829` | `0px` |
| `/school/fees-dashboard` | desktop / tablet / mobile | `200` | `88` / `69` / `63` | `496` / `352` / `396` | `0.0001` / `0` / `0` | `24` / `40` / `n/a` | `1362` / `985` / `1016` | `0px` |
| `/teacher/dashboard` | desktop / tablet / mobile | `200` | `47` / `55` / `32` | `132` / `136` / `412` | `0.0001` / `0.0002` / `0.0008` | `n/a` | `1003` / `965` / `929` | `0px` |
| `/parent/dashboard` | desktop / tablet / mobile | `200` | `36` / `62` / `66` | `604` / `620` / `600` | `0.0001` / `0.0002` / `0.0007` | `56` / `n/a` / `n/a` | `885` / `874` / `881` | `0px` |

---

## 3. PostgreSQL Indexes, Batching & Live `EXPLAIN (ANALYZE, BUFFERS)`

All 4 concurrent indexes in [0093_r2_perf_indexes.sql](file:///v:/Cascade/2026/Edu_core/database/src/migrations/0093_r2_perf_indexes.sql) are present and valid (`indisvalid = true`) in `pg_index`:
- `students_school_created_idx` (`ON students (school_id, created_at DESC)`)
- `student_attendance_school_section_date_idx` (`ON student_attendance (school_id, section_id, attendance_date)`)
- `student_attendance_school_student_date_idx` (`ON student_attendance (school_id, student_id, attendance_date DESC)`)
- `fee_payments_school_active_date_idx` (`ON fee_payments (school_id, payment_date DESC, id DESC) WHERE is_cancelled = false AND status <> 'REVERSED'`)

Live plans verified on PostgreSQL 16 (`Oakridge Global Academy` `24c12901-7efb-4fe8-bbf7-40ef5fbc0d89` + active test school):

| Query Pattern | Observed Plan Operator | Execution Time | Buffers |
|---|---|---|---|
| Recent Admissions (`students`, `LIMIT 20`, Oakridge) | `Index Scan using students_school_created_idx` | `0.161 ms` | `shared hit=7` |
| Section Attendance Window (`student_attendance`, Oakridge) | `Bitmap Index Scan on student_attendance_school_section_date_idx` | `0.721 ms` | `shared hit=35` |
| Student Attendance History (`student_attendance`, Oakridge) | `Bitmap Index Scan on student_attendance_school_student_date_idx` | `2.623 ms` | `shared hit=50 read=2` |
| Active Fee Receipts (`fee_payments`, small/Oakridge) | `Index Scan using fee_payments_school_active_date_idx` / `Incremental Sort` (`fee_payments_date_idx`) | `0.218 ms` / `0.860 ms` | `hit=2` / `hit=48` |
| `backfillMandatoryEnrollments` (`LIMIT 300 NOT EXISTS`, Oakridge `200` rows) | `Nested Loop Anti Join` (`Bitmap Index Scan` on `students_school_year_idx` + `student_subject_enrollments`) | `2.253 ms` | `hit=53 read=3` |

---

## 4. Multi-Tenant Load Benchmark (`50 -> 100 -> 200 -> 300 -> 500` VUs, `555c96b`)

18 real authenticated sessions across **4 demo schools** (`demo-cbse`, `demo-icse`, `demo-state`, `demo-international`) and **5 roles** (`SCHOOL_ADMIN`, `ACCOUNTANT`, `TEACHER`, `PARENT`, `STUDENT`), with mixed `POST /api/ux-events` DB telemetry writes and concurrent `POST /api/super-admin/impersonation/exit` + `/api/auth/session` probes against **1 Node process** (`DATABASE_POOL_MAX=10`, Redis unavailable -> L1/DB fallback, no PgBouncer):

| Stage | Completed / Total | RPS | p50 (ms) | p75 (ms) | p90 (ms) | p95 (ms) | p99 (ms) | `5xx` / NetErr / AuthDrops | `writes` (`POST /api/ux-events`) | RBAC Probes Fail | Leaks | PG Peak (`tot/act/idleTx/wait/slow>200ms`) | Event Loop p95 | Host CPU / Harness RSS |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **50 VUs** | `155 / 155` | `17.0` | `1796.9` | `2367.7` | `3286.5` | `3612.0` | `4413.7` | `0` / `0` / `0` (`0%`) | **`5 / 5`** | `0 / 5` | **`0`** | `14 / 6 / 10 / 0 / 0` (`txDelta=683`) | `32.10 ms` | `43.4%` / `70.3 MB` |
| **100 VUs** | `310 / 310` | `26.3` | `2407.8` | `2911.8` | `4073.5` | `5223.3` | `6193.3` | `0` / `0` / `0` (`0%`) | **`9 / 9`** | `0 / 10` | **`0`** | `14 / 7 / 10 / 2 / 0` (`txDelta=1339`) | `32.06 ms` | `38.9%` / `80.3 MB` |
| **200 VUs** | `619 / 620` | `28.4` | `4784.7` | `6078.0` | `8088.6` | `10009.0` | `11089.9` | `0` / `1` / `0` (`0.16%`) | **`17 / 17`** | `0 / 20` | **`0`** | `14 / 6 / 10 / 2 / 0` (`txDelta=2631`) | `32.39 ms` | `43.0%` / `110.7 MB` |
| **300 VUs** | `929 / 930` | `29.92` | `6554.4` | `8666.1` | `11552.8` | `14112.7` | `17763.4` | `0` / `1` / `0` (`0.11%`) | **`25 / 25`** | `0 / 30` | **`0`** | `14 / 7 / 10 / 1 / 0` (`txDelta=3981`) | `32.26 ms` | `40.5%` / `117.9 MB` |
| **500 VUs** | `1549 / 1550` | `35.22` | `10690.8` | `11378.1` | `15016.4` | `19234.8` | `21897.6` | `59` / `1` / `12` (`3.87%`) | **`42 / 42`** | `0 / 50` | **`0`** | `14 / 6 / 10 / 2 / 1` (`txDelta=5664`) | `32.01 ms` | `41.2%` / `126.0 MB` |

### Key Capacity Takeaways
1. **Zero Deadlocks (`40P01`) & 100% RLS Telemetry Write Success (`4ddf2a3`):** Fixing `/api/ux-events` RLS scoping and `feedPersistence` advisory xact locking eliminated `401` telemetry failures (`0% -> 100%` write success) and reduced `parent_feed_cards` deadlocks from recurring 500s to **0**.
2. **Saturation Knee Between 300 and 500 VUs on Single Node Without Redis/PgBouncer:** Node event-loop lag remained flat (`elLagP95 <= 32.39 ms`), proving Node JS CPU is not saturated; rather, single-process `pg-pool` (`max=10`) with Redis degraded (`NOAUTH`) peaks at ~`30–35 RPS`, queueing connections past 300 concurrent SSR requests until `pg-pool` connection-acquisition timeouts (`Error: timeout exceeded when trying to connect`) trigger `59` HTTP `500`s and `12` fail-closed redirects to `/login` at 500 VUs.

---

## 5. Single-Transaction `Promise.all` AST Audit & Remaining Inventory (`AG-07`)

Executed `pnpm run audit:tx-concurrency` ([audit-tx-concurrency.mjs](file:///v:/Cascade/2026/Edu_core/scripts/audit-tx-concurrency.mjs)) across **1,443** TypeScript files:
- **Remediated in `db202ab` / verified sequential (0 findings):** `hr/page.tsx`, `super-admin/dpdp/page.tsx`, `rolloverEngine.ts`, `erpAccountingPostingService.ts`, `boardProfileService.ts`, `feeAssignmentEngine.ts`, `dataExportWorker.ts`, `fees-dashboard/page.tsx` (pool-level independent `withTenant` calls).
- **Remaining Baseline Ratchet (`156` legacy sites across `87` files, `0` regressions allowed in CI):** `P1-WRITE-OR-FINANCE: 47`, `P2-BACKEND-READ: 60`, `P2-FRONTEND-SSR: 46`, `P3-TEST: 3`.

### 5.1 Priority 1 (`P1-WRITE-OR-FINANCE` — 47 sites)
- `backend/src/lib/admissionsScreeningService.ts`: `219`
- `backend/src/lib/bankReconciliationService.ts`: `156, 499`
- `backend/src/lib/chequeAndPettyCashService.ts`: `128, 768`
- `backend/src/lib/feeHardeningService.ts`: `490, 560`
- `backend/src/lib/feeLedgerReconciliation.ts`: `27`
- `backend/src/lib/importExportProcessor.ts`: `445, 498, 561, 636, 668, 713, 758, 822, 897, 944, 1152`
- `backend/src/lib/ledgerStatementService.ts`: `39`
- `backend/src/lib/sdmsReconciliationService.ts`: `196, 473, 705, 1046`
- `backend/src/lib/subLedgerService.ts`: `61`
- `frontend/src/app/(admin)/admissions/entrance/page.tsx`: `25`
- `frontend/src/app/(admin)/admissions/rte-compliance/page.tsx`: `21`
- `frontend/src/app/(admin)/exams/setup/enrollments/page.tsx`: `43`
- `frontend/src/app/(admin)/fees/collect/actions.ts`: `82`
- `frontend/src/app/(admin)/fees/reports/page.tsx`: `25`
- `frontend/src/app/(admin)/school/accounts/bank-reconciliation/actions.ts`: `92`
- `frontend/src/app/(admin)/school/accounts/journal-vouchers/actions.ts`: `134, 271`
- `frontend/src/app/(admin)/school/assign-fees/page.tsx`: `31`
- `frontend/src/app/(admin)/school/collect-fees/actions.ts`: `449, 555, 673, 760`
- `frontend/src/app/(admin)/school/collect-fees/page.tsx`: `51`
- `frontend/src/app/(admin)/school/concession-approvals/page.tsx`: `39`
- `frontend/src/app/(admin)/school/fee-audit/page.tsx`: `39`
- `frontend/src/app/(admin)/school/fee-challans/page.tsx`: `32`
- `frontend/src/app/(admin)/school/fee-groups/page.tsx`: `29`
- `frontend/src/app/(admin)/school/fees-carry-forward/page.tsx`: `58`
- `frontend/src/app/(admin)/school/fees-discount/page.tsx`: `37`
- `frontend/src/app/(admin)/school/online-payments/page.tsx`: `29`
- `frontend/src/app/api/accounting/export/route.ts`: `48`

### 5.2 Priority 2 (`P2-BACKEND-READ` — 60 sites; `P2-FRONTEND-SSR` — 46 sites) & `P3-TEST` (`3` sites)
- **Backend Read/Service (`60`):** `apaarConsentService.ts` (`568`), `apaarIdService.ts` (`541`), `boardRegistrationService.ts` (`95`), `chartOfAccountsEngine.ts` (`980`), `claimDistribution.ts` (`88`), `communicationLoop.ts` (`126, 165, 307, 392, 463, 528, 759`), `curriculumLanguageService.ts` (`230, 330`), `dayBookService.ts` (`46`), `examSeatingEngine.ts` (`408, 463, 800`), `examTimetableGenerator.ts` (`151, 525`), `financialReportsEngine.ts` (`728, 848, 925, 1046`), `hallTicketEligibility.ts` (`195, 744`), `hallTicketPdfData.ts` (`73, 177`), `ibIgcseService.ts` (`140`), `parentLinkage.ts` (`347`), `roleConsoleEngine.ts` (`206, 760, 862`), `rollNumberService.ts` (`624, 821, 1122`), `roomsService.ts` (`245, 432`), `streamManagementService.ts` (`102`), `studentAccess.ts` (`527`), `studentExitService.ts` (`93, 377, 395, 760`), `studentIdService.ts` (`101`), `studentLifecycleEngine.ts` (`1732, 2069`), `tallyMastersService.ts` (`55, 297, 443`), `timetableGenerator.ts` (`713, 1217, 1310`), `waitlistService.ts` (`172, 199, 530, 583, 902, 1067`), `yearEndClosingService.ts` (`57`).
- **Frontend SSR/Actions (`46`):** `(admin)/academics/actions/class-setup.actions.ts` (`144, 280, 307, 356`), `(admin)/academics/actions/reports.actions.ts` (`49, 98, 417, 419, 491, 568`), `(admin)/academics/classes/[classId]/page.tsx` (`107, 207, 282`), `(admin)/exams/admit-cards/page.tsx` (`112`), `(admin)/exams/analytics/page.tsx` (`59, 103`), `(admin)/exams/manage/page.tsx` (`58`), `(admin)/exams/marks/page.tsx` (`179`), `(admin)/exams/registration/page.tsx` (`41`), `(admin)/exams/report-cards/page.tsx` (`96`), `(admin)/exams/results-import/page.tsx` (`26`), `(admin)/exams/schedule/datesheet/[examId]/page.tsx` (`45`), `(admin)/exams/schedule/page.tsx` (`88`), `(admin)/exams/[id]/schedule/page.tsx` (`43`), `(admin)/hr/actions.ts` (`1110, 2384`), `(admin)/hr/teachingStaff.ts` (`86`), `(admin)/school/accounts/expenses/page.tsx` (`41`), `(admin)/school/accounts/incomes/page.tsx` (`38`), `(admin)/school/generate-due-slip/page.tsx` (`21`), `(admin)/school/installment-plans/page.tsx` (`36`), `(admin)/school/refunds/page.tsx` (`33`), `(admin)/school/transactions/page.tsx` (`96, 146`), `(admin)/settings/board-profile/page.tsx` (`26`), `(admin)/settings/board-switch/page.tsx` (`25`), `(admin)/settings/report-cards/page.tsx` (`25`), `(admin)/students/id-issuance/workspaceLoader.ts` (`155, 190`), `(student)/student/marks/marksActions.ts` (`280`), `(teacher)/teacher/grading/gradingActions.ts` (`876`), `(teacher)/teacher/question-bank/actions.ts` (`200`), `(teacher)/teacher/question-papers/actions.ts` (`151`), `api/exams/datesheet/[examId]/pdf/route.ts` (`53, 71`), `api/receipt/[id]/route.ts` (`177`).
- **Tests (`3`):** `backend/src/lib/__tests__/studentLifecycleEngine.test.ts` (`475, 698`), `backend/src/lib/__tests__/waitlistWorker.test.ts` (`299`).
