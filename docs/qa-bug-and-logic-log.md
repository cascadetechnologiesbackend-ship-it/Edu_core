# SchoolMitra (Edu_core) — Live QA Bug, Error & Logic Mismatch Log

> Maintained collaboratively by the **QA Tester Subagent** and **Bug & Logic Auditor Subagent**.  
> Every entry uses the structured `BUG-ID` format so issues can be triaged, fixed, and re-verified cleanly.

---

## Summary Table
| BUG-ID | Severity | Role / Route | Category | Summary | Status |
|---|---|---|---|---|---|
| BUG-001 | Critical | `SCHOOL_ADMIN` / `SUPER_ADMIN` · `/school/refunds` | Money / Double-Posting | `processFeeRefundForActor` lacks atomic `status='APPROVED'` CAS guard → concurrent process double-reverses invoice & ledger | Fixed (`05fce809`) |
| BUG-002 | Major | `SCHOOL_ADMIN` / `ACCOUNTANT` · `/school/refunds` | Money / Race Condition | `requestFeeRefundForActor` checks max refundable in tx #1, inserts in tx #2 without `FOR UPDATE` → concurrent requests exceed payment amount | Fixed (`05fce809`) |
| BUG-003 | Major | `SCHOOL_ADMIN` / `PRINCIPAL` · `/students/[id]` (TC Exit) | Logic / Cascade | `issueTransferCertificate` neither enforces `getStudentNocClearance` nor deactivates active bus passes / hostel allocations / library books | Open (Static Verified) |
| BUG-004 | Major | `TEACHER` / `ADMIN` · `/exams/marks` | RBAC / Lock Bypass | `saveSimpleMarkEntriesForActor` ignores subject-level `examMarksLocks` and omits over-max / negative marks validation | Fixed (`05fce809`) |
| BUG-005 | Major | `EXAM_COORDINATOR` · `/exams/*` | RBAC Mismatch | `ROLE_EXAM_PERMISSIONS` grants `exam.marks.lock` to `EXAM_COORDINATOR`, but `lockExamForActor` blocks via `ADMIN_LOCK_ROLES` | Fixed (`05fce809`) |
| BUG-006 | Major | `HR_MANAGER` / `SCHOOL_ADMIN` · `/hr` | Multi-Tenant / RLS | `leaveEngine.ts` runs bare `db.query`/`db.insert` without `withTenant(schoolId)` (fail-closed returns 0 rows under RLS) | Fixed (`05fce809`) |
| BUG-007 | Major | `SCHOOL_ADMIN` · `/academics` | Multi-Tenant / RLS | `academics.ts` router line 212 runs bare `db.query.sections.findFirst` without `withTenant(schoolId)` | Fixed (`05fce809`) |
| BUG-008 | Major | `STUDENT` · `/student/homework` (Offline PWA) | Offline / Data Integrity | `studentSubmissionQueue.ts` lacks cross-tab/cross-call sync lock and `studentId` session scoping on shared devices | Open (Static Verified) |
| BUG-009 | Minor | Multiple Backend Services | Concurrency / pg.Pool | Widespread `Promise.all` over `tx.query.*` inside a single `withTenant` Drizzle transaction client (reused via `AsyncLocalStorage`) | Open (Static Verified) |
| BUG-010 | Minor | `SCHOOL_ADMIN` · `/admissions` | State Machine | `LEGAL_ADMISSION_TRANSITIONS.SCREENING` allows direct jump to `ENROLLED`, bypassing `OFFER_LETTER` / approval step | Open (Needs Confirmation) |
| BUG-011 | Critical | `SCHOOL_ADMIN` · `/admin/day-one` & Global Setup Dock | DB Schema / 500 | `setupReadinessService.ts:746` queried nonexistent column `es.is_active` on `exam_schedules` → `500` on every admin page Setup Dock | Fixed (`05fce809`) |
| BUG-012 | Major | `SCHOOL_ADMIN` · `/hr?tab=allocations` | API / 500 & UI Revert | `hr.allocations.assignClassTeacher` returns `500 <empty response>` on conflict transfer; `<select>` stays stuck on un-saved value | Fixed (23505 guard + controlled `TeacherPicker` + unit test) |
| BUG-013 | Major | `SCHOOL_ADMIN` · All Admin Pages | SSR / Hydration | `SidebarIcon.tsx` (`cy` 12→8) & `Sidebar.tsx` (`data-tour-id`) hydration mismatch forces full CSR fallback & flickers `Timetables` nav link | Verified Clean (static import, consistent SSR/CSR markup) |
| BUG-014 | Minor | `SCHOOL_ADMIN` · `/hr` Overview | Logic / Data Contradiction | Shows `4 Total Staff` / `0 active` contradicting `/admin/day-one` (`4 active`); `OverviewTab.tsx:118` filters `s.status === "ACTIVE"` | Fixed (`05fce809`) |
| BUG-015 | Minor | `SCHOOL_ADMIN` · `/timetables` | UX / Copy | Period 1 opens modal titled `Period 2` (Assembly off-by-one), internal `(WP1)` leak, hardcoded Hindi on EN tenant, wrong quick-fill subjects | Fixed (`periodName` label, teacher name display, lead auto-reset) |
| BUG-016 | Major | All Roles · Layout Guards | Auth / Resilience | Every role layout redirects to `/login?error=SessionExpired` when `getBackendServerAuth()` returns null on transient `500`/proxy hiccups | Fixed (discriminated `getBackendServerAuthResult` + fail-closed `BackendUnavailableState`) |
| BUG-017 | Minor | `SCHOOL_ADMIN` · `/settings/roles` | RBAC / UX | `EXAM_COORDINATOR` missing from Configured Roles list; Student/Parent display generic `"User"` name; sidebar omits `Role & Access` | Open (Live Verified) |
| BUG-018 | Minor | `PRINCIPAL` · `/principal/dashboard` | UX / Copy | Breadcrumb reads `... Admin` under Principal role; `Pending roll call:` lists 12 of 15 sections with no `+3 more` indicator | Partially Fixed (Batch 2) |
| BUG-019 | Minor | `ACCOUNTANT` · `/school/fees-dashboard` | UX / Copy | Leaks wireframe headings (`BAND 1: CORE FINANCIAL METRICS...`, `Real-Time SQL Aggregated Telemetry`), breadcrumb says `Admin`, 2FA says `Leadership Seat` | Fixed (Batch 2) |
| BUG-020 | Minor | `TEACHER` · `/teacher/dashboard` | Logic / Zero-Clutter | Triggers `ACTION REQUIRED · Cutoff Passed · Attendance pending for Class 1-A (0 students)` with active `Mark Attendance` button | Open (Live Verified) |
| BUG-021 | Major | `SCHOOL_ADMIN` · `/hr?tab=directory` | UI / Onboarding | Top-level "Onboard Staff" modal Department & Designation comboboxes (`StaffTab.tsx:1141-1165`) render empty listbox despite 12 existing departments | Fixed (Batch 2) |
| BUG-022 | Major | `SCHOOL_ADMIN` · `/academics/classes/[id]` | Logic / Fabricated Data | Class 2 Hub with **0 enrolled students** displays fabricated `ATTENDANCE RATE: 92% (30-day avg)` (violates Charter Law #4: fabricate nothing) | Fixed (Batch 2) |
| BUG-023 | Minor | `SCHOOL_ADMIN` · `/academics` vs Class Hub | Logic / Contradiction | `/academics` grid shows `Timetable: done` for Class 2, while Class 2 Hub Overview shows `Timetable Missing` ("No periods are scheduled yet") | Fixed (uses live `timetableCountByClass`) |
| BUG-024 | Minor | `SCHOOL_ADMIN` · `/admissions/[id]` | UI / State Sync | After changing `APPLIED -> OFFER_LETTER`, status `<select>` shows `SCREENING (Not Allowed)` until reload | Fixed (controlled `value={selectedStatus}` synced via `useEffect`) |
| BUG-025 | Major | `SCHOOL_ADMIN` · `/academics/classes/[id]?tab=roster` | Money / Logic | Newly enrolled `QA Rohan Patel` shows `FEE STATUS: PAID` before any fee payment (likely fallback when 0 invoices/overdue) | Fixed (Batch 2) |
| BUG-026 | Minor | `SCHOOL_ADMIN` · `/admissions` | UI / Navigation | `<button>` inside `<Link>` (`+ New Admission`) and table link `APP/2026/0002` fail to trigger navigation reliably on click | Fixed (Batch 2) |

---

## Detailed Findings

### BUG-001 — Fee Refund Double-Processing & Ledger Double-Reversal
- **Severity:** Critical
- **Source:** Proactive Static Audit (Day 3 — Fees & Accounting)
- **File & Lines:** `backend/src/lib/fees/feesOperationsService.ts:2694-2775` (`processFeeRefundForActor`)
- **Root Cause:**
  1. Reads `refund.status === "APPROVED"` in transaction #1 (`withTenant` at line 2694).
  2. Performs external gateway refund outside any DB lock (lines 2743–2759).
  3. Opens transaction #2 (line 2762) and executes `tx.update(feeRefunds).set({ status: "PROCESSED" }).where(and(eq(feeRefunds.id, refund.id), eq(feeRefunds.schoolId, school.id)))` **without** `eq(feeRefunds.status, "APPROVED")` in the `WHERE` clause or checking `.returning()`.
- **Impact:** Two concurrent clicks on "Process Refund" (or a retry after network timeout) both pass the `APPROVED` check, both decrement `invoice.paidAmount`, both increment `invoice.balanceAmount`, and both post duplicate refund reversal entries.
- **Suggested Fix:** Inside transaction #2, perform an atomic compare-and-swap: `.where(and(eq(feeRefunds.id, refund.id), eq(feeRefunds.schoolId, school.id), eq(feeRefunds.status, "APPROVED"))).returning()`, aborting cleanly if 0 rows are updated. Do the same CAS pattern in `approveFeeRefundForActor` (line 2606) with `eq(feeRefunds.status, "PENDING")`.

---

### BUG-002 — Concurrent Refund Requests Can Exceed Payment Amount
- **Severity:** Major
- **Source:** Proactive Static Audit (Day 3 — Fees & Accounting)
- **File & Lines:** `backend/src/lib/fees/feesOperationsService.ts:2501-2538` (`requestFeeRefundForActor`)
- **Root Cause:** Computes `paidNum - alreadyRefunded` using floating point (`parseFloat`) in transaction #1 (line 2501), closes the transaction, then inserts into `feeRefunds` in a separate transaction #2 (line 2529) without a `SELECT ... FOR UPDATE` lock on the `fee_payments` row or integer-paise arithmetic.
- **Impact:** Two concurrent refund requests for the same receipt both read `alreadyRefunded = 0`, pass validation, and insert `PENDING` refunds totaling up to 200% of the paid amount.
- **Suggested Fix:** Combine the read, balance check (using `toPaise`), and insert inside a single `withTenant` transaction after locking the `fee_payments` row with `.for("update")`.

---

### BUG-003 — Transfer Certificate (TC) Issuance Does Not Enforce NOC Clearance or Cascade Exits
- **Severity:** Major
- **Source:** Proactive Static Audit (Day 2 / Day 7 — TC Exit Cascades)
- **File & Lines:** `backend/src/lib/studentExitService.ts:103-156`, `369-570`, `808`
- **Root Cause:**
  1. `getStudentNocClearance()` (lines 103–156) checks pending `bookIssues`, active `studentBusPasses`, and active `hostelAllocations`, but it is **only** called by the read-only workspace loader at line 808.
  2. `issueTransferCertificate()` (lines 369–570) marks `students.isActive = false`, updates scholar register, and emits `StudentExitedEvent` — **without** checking NOC clearance and **without** deactivating active bus passes or hostel allocations.
  3. Repo-wide search confirms **zero** subscribers/handlers exist for `StudentExitedEvent` in `backend/src`.
- **Impact:** Exited students retain active bus passes, active hostel beds, and unreturned/unflagged library books after TC issuance.
- **Suggested Fix:** Either block `issueTransferCertificate()` when `noc.libraryPendingBooks > 0 || noc.transportActivePasses > 0 || noc.hostelActiveAllocations > 0` (unless an audited Principal override is supplied), and explicitly deactivate `studentBusPasses` / `hostelAllocations` inside the exit transaction.

---

### BUG-004 — Bulk Marks Entry Bypasses Subject-Level Lock & Over-Max Validation
- **Severity:** Major
- **Source:** Proactive Static Audit (Day 5 — Exams Lifecycle)
- **File & Lines:** `backend/src/lib/exams/examsOperationsService.ts:2655-2825` (`saveSimpleMarkEntriesForActor`)
- **Root Cause:**
  1. Only checks the exam-level `exam.isLocked` flag (line 2688); unlike the other marks path (lines 2357–2370), it **never** queries `examMarksLocks` for `(examId, classId, subjectId)` with `status === "LOCKED"`.
  2. Never validates `entry.maxMarks > 0` or `0 <= entry.marksObtained <= entry.maxMarks` before invoking `calculateGrade()` and persisting to `mark_entries`.
- **Impact:** Teachers can overwrite marks on a subject explicitly locked by Admin/Principal, and negative or >max marks can be saved directly to the DB.
- **Suggested Fix:** Check `examMarksLocks` per `(examId, classId, subjectId)` inside `saveSimpleMarkEntriesForActor` (rejecting when `LOCKED`), and validate finite bounds `maxMarks > 0`, `marksObtained >= 0`, `marksObtained <= maxMarks` (unless `isAbsent`/`isMedicalExempt`).

---

### BUG-005 — `EXAM_COORDINATOR` Granted `exam.marks.lock` in Registry but Blocked by Service
- **Severity:** Major
- **Source:** Proactive Static Audit (Day 5 — Exams RBAC)
- **File & Lines:** `backend/src/lib/examPermissions.ts:61-72` vs `backend/src/lib/exams/examsOperationsService.ts:142,201-203`
- **Root Cause:** `ROLE_EXAM_PERMISSIONS.EXAM_COORDINATOR` explicitly includes `"exam.marks.lock"` (line 69), but `lockExamForActor()` calls `requireAuth(ADMIN_LOCK_ROLES)` where `ADMIN_LOCK_ROLES = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]` (line 142).
- **Impact:** `EXAM_COORDINATOR` cannot lock exam marks despite being granted `exam.marks.lock` in the canonical permission registry.
- **Suggested Fix:** Align `ADMIN_LOCK_ROLES` / `lockExamForActor` with `ROLE_EXAM_PERMISSIONS` (or remove `exam.marks.lock` from `EXAM_COORDINATOR` if locking is strictly Admin/Principal-only).

---

### BUG-006 — `leaveEngine.ts` Executes Bare `db.*` Queries Without `withTenant(schoolId)`
- **Severity:** Major
- **Source:** Proactive Static Audit (Multi-Tenant / RLS)
- **File & Lines:** `backend/src/lib/leaveEngine.ts:21,26,34,59,68`
- **Root Cause:** Queries `staff`, `leaveTypes`, `leaveBalances` and inserts into `leaveBalances` using bare `db` instead of `withTenant(schoolId, (tx) => ...)`.
- **Impact:** Under PostgreSQL RLS fail-closed mode, `leaveEngine` reads 0 rows and silently skips year-end leave rollover / carry-forward. (Note: `backend/src/lib/teacherEventEngine/notificationMatrixTeacher.ts:219,240,262,291` has the same bare-`db` anti-pattern for `pushNotificationLogs` and `userPushSubscriptions`.)
- **Suggested Fix:** Wrap the entire rollover operation inside `withTenant(schoolId, async (tx) => ...)` and replace all `db.` references with `tx.`.

---

### BUG-007 — Bare `db.query.sections.findFirst` in `academics` Router
- **Severity:** Major
- **Source:** Proactive Static Audit (Multi-Tenant / RLS)
- **File & Lines:** `backend/src/server/routers/academics.ts:212`
- **Root Cause:** `db.query.sections.findFirst({ where: and(eq(sections.id, input.id), eq(sections.schoolId, schoolId)) })` uses bare `db` instead of `withTenant(schoolId, ...)`.
- **Impact:** Under RLS fail-closed enforcement, `existingSection` returns `undefined`, breaking section updates with a false `NOT_FOUND`.
- **Suggested Fix:** Wrap line 212 in `withTenant(schoolId, (tx) => tx.query.sections.findFirst(...))`.

---

### BUG-008 — Offline Homework Submission Queue Lacks Global Lock & Student Scoping
- **Severity:** Major
- **Source:** Proactive Static Audit (Student PWA Offline Queue)
- **File & Lines:** `frontend/src/lib/offline/studentSubmissionQueue.ts:221-225`, `351-354`, `382-395`
- **Root Cause:**
  1. `isSyncing` (line 384) is scoped only to each `registerStudentOnlineSyncListener()` closure — manual retry + `online` event (or two tabs) execute `syncQueuedStudentSubmissions()` concurrently.
  2. Queue entries are keyed only by `assignmentId` with no `studentId` check on replay (`submitHomeworkAction` derives student from active session). On a shared family/school device, if Student A logs out while offline and Student B logs in, Student A's queued homework can be submitted under Student B's identity.
  3. Line 351–354 does not `await` the IndexedDB `put` transaction on failure, allowing stale state between `localStorage` and IndexedDB.
- **Impact:** Duplicate replay attempts and cross-student homework submission risk on shared devices.
- **Suggested Fix:** Add a module-level + Web Locks/localStorage mutex around `syncQueuedStudentSubmissions`, scope queue keys by `${studentId}:${assignmentId}`, skip/clear items that don't match the active `studentId`, and `await` IndexedDB transaction completion.

---

### BUG-009 — `Promise.all` Over Single `tx` Client Inside `withTenant` Transactions
- **Severity:** Minor (High Latent Risk on `pg@9` / Error Aborts)
- **Source:** Proactive Static Audit (Concurrency)
- **File & Lines:** Widespread across backend services — confirmed examples include:
  - `backend/src/lib/studentExitService.ts:117,784`
  - `backend/src/lib/fees/feeCollectionService.ts:1472,1735`
  - `backend/src/lib/fees/feesOperationsService.ts:1416,1508,1619,1794,1953,2347,2926`
  - `backend/src/lib/timetable/timetableOperationsService.ts:2036,2585,2943,3095,3169`
  - `backend/src/lib/library/libraryService.ts:91,375`
  - `backend/src/lib/transport/transportService.ts:135,626`
- **Root Cause:** `database/src/tenant.ts:142-145` reuses the active `pg.PoolClient` transaction across nested `withTenant(schoolId, ...)` calls via `AsyncLocalStorage`. Running `Promise.all([tx.query..., tx.query...])` issues concurrent queries on a single `pg.Client` connection (deprecated in `pg@8`, throws in `pg@9`, and causes `25P02` cascade failures if one query errors).
- **Suggested Fix:** Convert `Promise.all` blocks that share a `tx` client to sequential `await` statements (or split strictly read-only independent dashboards into separate pooled queries if safe under RLS).

---

### BUG-010 — Admissions State Machine Permits `SCREENING -> ENROLLED` Direct Jump
- **Severity:** Minor (Needs Product Confirmation)
- **Source:** Proactive Static Audit (Day 2 — Admissions State Machine)
- **File & Lines:** `packages/validators/src/admissionsStateMachine.ts:25`
- **Root Cause:** `LEGAL_ADMISSION_TRANSITIONS.SCREENING` includes `"ENROLLED"`, allowing an application to jump straight from `SCREENING` to `ENROLLED` without passing through `OFFER_LETTER` (whereas `APPLIED`, `ENTRANCE_TEST`, `INTERVIEW`, and `WAITLISTED` all block direct jumps to `ENROLLED`).
- **Impact:** Could allow bypassing Principal approval / offer letter acceptance steps if not intentionally designed as a fast-track.
- **Suggested Fix:** Confirm with product whether direct `SCREENING -> ENROLLED` is intentional; if not, remove `"ENROLLED"` from `LEGAL_ADMISSION_TRANSITIONS.SCREENING`.

---

### BUG-011 — `adminOps.getEssentialSetupReadiness` Crashes with 500 (`column es.is_active does not exist`)
- **Severity:** Critical (**Verified Fixed In-Flight** — `AND es.is_active = true` removed at line 746; dock recovered live to `12/14 Next: Build First Timetable Slot`)
- **Source:** Live Browser QA (`SCHOOL_ADMIN` · `/admin/day-one` & Global Floating Setup Dock) + Code Verification
- **File & Lines:** `backend/src/lib/settings/setupReadinessService.ts:745-747`
- **Root Cause:** Raw SQL query inside `getEssentialSetupReadinessForActor()` filters `exam_schedules` using `WHERE es.school_id = ${schoolId}::uuid AND es.is_active = true`, but `exam_schedules` has no `is_active` column.
- **Impact:** `GET /trpc/adminOps.getEssentialSetupReadiness` returns `500` on `/admin/day-one` and **every** admin page hosting the global floating Setup Dock. The `Essential School Setup Roadmap` stays permanently stuck on `"Loading live readiness checklist from database…"`.
- **Suggested Fix:** Remove `AND es.is_active = true` (or replace with the actual active/status/deleted_at column on `exam_schedules`).

---

### BUG-012 — `hr.allocations.assignClassTeacher` Returns 500 Empty Response & Leaves Dropdown Stuck
- **Severity:** Major
- **Source:** Live Browser QA (`SCHOOL_ADMIN` · `/hr?tab=allocations`) + Code Verification
- **File & Lines:** `backend/src/server/routers/hr.ts:508-520`, `backend/src/lib/hr/hrService.ts:3766`, `backend/src/lib/hr/teacherAllocationCore.ts:151-250`
- **Root Cause:** When assigning already-assigned class teacher `Ananya Verma` (Class 1 A) to `UKG A` (`sectionId: b5019954-23b6-400c-9abd-60487af2131a`, `forceTransfer: false`), `POST /trpc/hr.allocations.assignClassTeacher` returned `500` with `<empty response>` instead of returning the structured `{ success: false, conflict: ... }` payload. On the frontend, the `<select>` for `UKG A` stayed visually stuck on `Ananya Verma` instead of reverting.
- **Impact:** Blocks class-teacher conflict/transfer flow and misleads the admin into thinking the transfer happened.
- **Suggested Fix:** Diagnose backend exception in `hr.allocations.assignClassTeacher` / `checkClassTeacherConflictCore` and revert the controlled `<select>` value on mutation failure.

---

### BUG-013 — React Hydration Mismatch in Admin Sidebar Forces Full CSR Fallback
- **Severity:** Major
- **Source:** Live Browser QA (`SCHOOL_ADMIN` · `/dashboard`, `/admin/day-one`, `/timetables`, `/hr`) + Code Verification
- **File & Lines:** `frontend/src/components/layout/SidebarIcon.tsx:95-96`, `frontend/src/components/layout/Sidebar.tsx`
- **Root Cause:** SSR and client render different nav items / icons / classes (`Prop cy did not match. Server: "12" Client: "8"`, `Extra attributes from the server: data-tour-id`, and `Sidebar.tsx:41:11` server `className` includes `print:hidden` while client omits `print:hidden`), triggering `Uncaught Error: There was an error while hydrating. Entire root will switch to client rendering.`
- **Impact:** Console error on every admin route, full root CSR bailout (hurts INP/LCP), and transient disappearance of the `Timetables` link under `ACADEMIC` on `/admin/day-one` and `/hr`.
- **Suggested Fix:** Ensure `Sidebar.tsx` renders identical initial nav markup on server and client (no client-only role/tour-id/collapsed state divergence during first hydration pass).

---

### BUG-014 — HR Overview Shows `4 Total Staff / 0 active` (Contradicts Day One Readiness)
- **Severity:** Minor
- **Source:** Live Browser QA (`SCHOOL_ADMIN` · `/hr` Overview) + Code Verification
- **File & Lines:** `frontend/src/app/(admin)/hr/tabs/OverviewTab.tsx:118` (and `125,280` for PII-safe initials-only Recent Hires)
- **Root Cause:** `const activeStaff = staffList.filter((s) => s.status === "ACTIVE").length;` expects `s.status === "ACTIVE"`, while `/admin/day-one` counts active staff using `is_active = true`. When imported staff have a different/null `status` field, the card shows `0 active`. Also, `Recent Hires` intentionally renders initials only (`PII-safe` comment at line 125).
- **Impact:** Confusing data contradiction between `/hr` and `/admin/day-one`.
- **Suggested Fix:** Align active count with `s.isActive === true` (or normalize `status` during staff import/projection).

---

### BUG-015 — `/timetables` Modal Off-by-One, Internal Label Leak & Hardcoded Copy
- **Severity:** Minor
- **Source:** Live Browser QA (`SCHOOL_ADMIN` · `/timetables`) + Code Verification
- **File & Lines:**
  - `frontend/src/app/(admin)/academics/timetable/generator/TimetableGeneratorClient.tsx:370` (leaks internal label: `Match subject lab category to room labCategory (WP1)`)
  - `/timetables` cell modal: clicking Period 1 (8:15 AM – 8:50 AM) opens `Schedule MONDAY • Period 2`, saving shows toast `Period 2 (MON) saved`, and `/teacher/timetable` also shows `P2` (Morning Assembly counted as #1)
  - Assigning `English` does not auto-populate its lead teacher (`Ananya Verma`) from HR Allocations; saved period card renders raw email (`teacher@srividyapublic.edu.in`) instead of teacher name
  - Quick-fill subject list shows ALL school subjects (Accountancy, Biology, Physics, etc.) for Class 1 instead of mapped subjects
  - Modal Advanced Settings hardcodes Hindi (`ROOM / कमरा`, `Unassigned / आवंटित नहीं`) on an English tenant
  - `Bell Schedule` tab badge shows `282` periods while defaulting to `School-Wide Fallback (All Classes)` (`0 periods configured`)
  - `SECTIONS SCHEDULED` KPI stays stale (`1`) after `Copy Monday to Week` until switching tabs (`2`)
- **Suggested Fix:** Use instructional period numbering excluding Assembly, filter quick-fill subjects to the selected class's mapped subjects, remove `(WP1)` dev suffix, localize labels cleanly, and default Bell Schedule view to a class with configured periods.

---

### BUG-016 — Transient `500`/Backend Hiccups Trigger Spurious `SessionExpired` Logout Redirects
- **Severity:** Major
- **Source:** Live Browser QA (`SCHOOL_ADMIN` · `/settings/roles`, `/attendance`, `/library`) + Code Verification
- **File & Lines:** `frontend/src/app/(admin)/layout.tsx:26-30` (and identical pattern in `(accountant)`, `(principal)`, `(teacher)`, `(student)`, `(parent)`, `(librarian)`, `(driver)`, `(transport-manager)` layouts)
- **Root Cause:** Every role layout does `const authState = await getBackendServerAuth(); if (!authState?.user) redirect("/login?error=SessionExpired");`. A transient `500` or proxy reset on `/api/auth/me` is indistinguishable from an actual `401 Unauthorized`, causing spurious logouts mid-session (3 times in 5 minutes).
- **Suggested Fix:** Return a discriminated union from `getBackendServerAuth()` (`authenticated` | `unauthenticated` (401/403) | `backend_unavailable` (5xx/timeout)). Only redirect to `/login?error=SessionExpired` on confirmed `unauthenticated`; render a retryable transient-error banner/screen on `backend_unavailable`.

---

### BUG-017 — `/settings/roles` Omits `EXAM_COORDINATOR` & Shows Generic `"User"` Names
- **Severity:** Minor
- **Source:** Live Browser QA (`SCHOOL_ADMIN` · `/settings/roles`)
- **Observations:**
  - `Configured Roles (10)` excludes `EXAM_COORDINATOR` even though it is a canonical role in `examPermissions.ts` and `setupReadinessService.ts`.
  - Under `User Access (6)`, Student (`student.adm-2026-0001@...`) and Parent (`parent.aarav@example.com`) display generic name `"User"` instead of `"Aarav Sharma"` / `"Rajesh Sharma"`.
  - All 5 non-admin seeded accounts carry `Pwd Reset Req` flag.
  - Sidebar omitted `Role & Access` and `Timetables` links while on `/settings/roles` and `/school/fee-structures` (likely related to `BUG-013` hydration fallback).
- **Suggested Fix:** Include `EXAM_COORDINATOR` in the roles directory query, resolve display names from encrypted student/parent profile records (or fallback email prefix), and fix `BUG-013` sidebar hydration.

---

### BUG-018 — Principal Dashboard Breadcrumb Says `Admin` & Truncates Pending Sections Silently
- **Severity:** Minor
- **Source:** Live Browser QA (`PRINCIPAL` · `/principal/dashboard`)
- **Observations:**
  - Breadcrumb reads `Sri Vidya Public School Admin` even when logged in as `PRINCIPAL`.
  - `Pending roll call:` lists 12 of 15 unmarked sections (Nursery A through Class 9 A) without `…` or `+3 more`.
- **Suggested Fix:** Render role-aware breadcrumb label (`Principal`) and append `+N more` when truncating the unmarked sections list.

---

### BUG-019 — Accountant Portal Leaks Internal Wireframe Headings & Wrong Role Copy
- **Severity:** Minor
- **Source:** Live Browser QA (`ACCOUNTANT` · `/school/fees-dashboard`, 2FA setup)
- **Observations:**
  - `/school/fees-dashboard` renders internal wireframe/dev copy: `BAND 1: CORE FINANCIAL METRICS & QUICK DRILLS` and `Real-Time SQL Aggregated Telemetry`.
  - Breadcrumb still displays `Sri Vidya Public School Admin` under `ACCOUNTANT` (same root cause as `BUG-018`).
  - 2FA setup screen says `"Protect Leadership Seat"` for `ACCOUNTANT`.
- **Suggested Fix:** Replace dev/wireframe headings with clean user-facing labels (`Key Financial Metrics`, `Live Collection Summary`), make breadcrumb role-aware, and adjust 2FA copy for non-leadership staff seats.

---

### BUG-020 — Teacher Dashboard Fires Overdue Attendance Alert for 0-Student Section
- **Severity:** Minor
- **Source:** Live Browser QA (`TEACHER` · `/teacher/dashboard`)
- **Observation:** Shows `ACTION REQUIRED · Cutoff Passed · Attendance pending for Class 1-A (0 students) / 0 students waiting` with an active `Mark Attendance` CTA.
- **Root Cause:** Zero-Clutter feed card emits an overdue attendance action even when the section has `0` active enrolled students.
- **Suggested Fix:** Suppress attendance-pending / cutoff-passed cards when a section's active student count is `0`.

---

### BUG-021 — HR "Onboard Staff" Modal Comboboxes Render Empty Listbox
- **Severity:** Major
- **Source:** Run 2 Live Browser QA (`SCHOOL_ADMIN` · `/hr?tab=directory`) + Code Verification
- **File & Lines:** `frontend/src/app/(admin)/hr/tabs/StaffTab.tsx:1141-1165`
- **Root Cause:** Top-level "Onboard Staff" modal passes `trackDepartments` / `trackDesignations` to `<Combobox>`, which renders an empty listbox (only offering `Create new Department "..."`) even though 12 departments exist. Using "Add Staff" inside a department card works around it by pre-filling both fields.
- **Suggested Fix:** Fix `trackDepartments` / `trackDesignations` filtering or `<Combobox>` options rendering when `selectedTrack` changes or modal opens.

---

### BUG-022 — Class 2 Hub Displays Fabricated `92%` Attendance Rate for 0 Enrolled Students
- **Severity:** Major (Charter Law #4 violation: *"audit everything, fabricate nothing"*)
- **Source:** Run 2 Live Browser QA (`SCHOOL_ADMIN` · `/academics/classes/09238ad9-70d0-43df-8664-4f5b92628aff`)
- **Observation:** With **0 enrolled students**, Class 2 Hub renders `ATTENDANCE RATE: 92% (30-day avg)`.
- **Suggested Fix:** Return `null` / `"—"` / `"No data"` when enrolled students or attendance records count is `0`.

---

### BUG-023 — `/academics` Grid & Class Hub Disagree on Timetable Readiness
- **Severity:** Minor
- **Source:** Run 2 Live Browser QA (`SCHOOL_ADMIN` · `/academics` vs `/academics/classes/[id]`)
- **Observation:** `/academics` class grid displays `Timetable: done` for Class 2, while Class 2 Hub Overview reports `Timetable Missing` ("No periods are scheduled yet").
- **Suggested Fix:** Align `/academics` grid badge with the actual `timetable_periods` count for that class (matching Class Hub).

---

### BUG-024 — Admissions Status `<select>` Displays Wrong Option After Transition
- **Severity:** Minor
- **Source:** Run 2 Live Browser QA (`SCHOOL_ADMIN` · `/admissions/[id]`)
- **Observation:** Immediately after transitioning `APPLIED` → `OFFER_LETTER`, the status dropdown displays `SCREENING (Not Allowed)` instead of `OFFER LETTER (Current)` until reload or another transition.
- **Suggested Fix:** Re-sync controlled `<select>` value with server-returned `status` after status mutation.

---

### BUG-025 — Newly Enrolled Student Shows `FEE STATUS: PAID` With Zero Payments
- **Severity:** Major (Financial Misrepresentation / Charter Law #4)
- **Source:** Run 2 Live Browser QA (`SCHOOL_ADMIN` · `/academics/classes/[id]?tab=roster`)
- **Observation:** Right after enrolling `QA Rohan Patel` (`ADM-2026-0002`) into Class 1 A with no payments recorded, the Class Hub Roster badge displays `FEE STATUS: PAID`.
- **Suggested Fix:** Distinguish `"NO INVOICES"` / `"UNBILLED"` from `"PAID"` when a student has 0 fee invoices generated; ensure fee invoice generation runs cleanly on enrollment.

---

### BUG-026 — `/admissions` Links & `+ New Admission` Button Unreliable on Click
- **Severity:** Minor
- **Source:** Run 2 Live Browser QA (`SCHOOL_ADMIN` · `/admissions`)
- **Observation:** `<button>` nested inside `<Link>` (`+ New Admission`) and table link `APP/2026/0002` failed to trigger client navigation reliably; direct URL navigation worked immediately.
- **Suggested Fix:** Avoid nesting interactive `<button>` inside `<Link>` (style `<Link>` directly as button) and ensure row/link click targets are unobstructed.
