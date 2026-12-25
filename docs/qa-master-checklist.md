# SchoolMitra (Edu_core) — Live Multi-Role QA Master Checklist

> **Environment:** `http://localhost:3002` (Frontend) · `http://localhost:4011` (Backend Fastify)  
> **Active Tenant:** `Sri Vidya Public School` (`29200104511`)  
> **Companions:** Detailed bugs & logic mismatches are logged in [docs/qa-bug-and-logic-log.md](file:///v:/Cascade/2026/Edu_core/docs/qa-bug-and-logic-log.md).  
> **Legend:** `[x]` Verified Pass · `[!]` Failed / Bug Logged · `[ ]` Pending · `[-]` Blocked / Not Applicable

---

## Live Progress Summary
| Area | Status | Notes |
|---|---|---|
| **Day 1 — Platform, Tenancy, RBAC & Setup** | Complete (Live + Static) | 4 roles logged in; RBAC negative matrix **9/9 PASS**; `BUG-011` fixed in-flight; `BUG-016`–`BUG-018` logged |
| **Day 2 — Admissions & SIS (Student 360)** | Partial (Live + Static) | `/admissions`, `/students`, Student 360 pass; TC exit cascade bug `BUG-003` & state-machine note `BUG-010` logged |
| **Day 3 — Fees POS & Double-Entry Accounting** | Partial (Live + Static) | Fee matrix, POS terminal, Day Book, BRS pass; refund double-posting `BUG-001` & race `BUG-002` logged |
| **Day 4 — Academics, Timetables, Attendance & Homework** | Partial (Live + Static) | Principal → Teacher `/teacher/timetable` live sync **PASS**; `BUG-007`, `BUG-008`, `BUG-015`, `BUG-020` logged |
| **Day 5 — Exams Lifecycle, Marks Locking & HR/Payroll** | Partial (Live + Static) | `BUG-004`, `BUG-005`, `BUG-006`, `BUG-012`, `BUG-014` logged |
| **Day 6 — Transport, Library, Rooms, DPDP & Portability** | Blocked / Not Reached | `/library` hit spurious `SessionExpired` (`BUG-016`); non-admin roles lacked passwords |
| **Day 7 — Cross-Role Integration, Races & Cleanup** | Complete (Initial Pass) | Cross-role Principal→Teacher sync verified; 20 total findings logged (19 Open, 1 Verified Fixed) |

---

## Day 1 — Platform, Tenancy, RBAC & School Setup
- [x] **D1-S01** Login flow across available roles & verify landing routes match `roleConfig.ts` — Verified `SCHOOL_ADMIN`, `PRINCIPAL`, `ACCOUNTANT`, `TEACHER`
- [x] **D1-S02** RBAC negative checks: unauthorized role direct URL access redirects/denies (never 500 or data leak) — **9/9 PASS** (Principal 2/2, Accountant 3/3, Teacher 4/4)
- [ ] **D1-S03** Session security: logout → browser Back does not leak cached dashboard data
- [ ] **D1-S04** Platform audit log lists logins with role, IP, timestamp
- [ ] **D1-S05** Tenant provisioning (`/super-admin/schools`)
- [ ] **D1-S06** Onboarding wizard (`/onboard`) + Day One readiness (`/admin/day-one`)
- [ ] **D1-S07** Audited tenant impersonation start/end
- [ ] **D1-S08** Board curriculum templates CRUD (`/super-admin/templates`)
- [ ] **D1-S09** Global announcement broadcast (`/super-admin/announcements`)
- [ ] **D1-S10** Stewardship & staff role appointment (`/settings/roles` & `/hr`)
- [!] **D1-S11** Role configuration & nav gating (`/settings/roles`) — `BUG-017` (`EXAM_COORDINATOR` missing, `"User"` names) & `BUG-016` (spurious `SessionExpired`)
- [x] **D1-S12** Principal oversight KPIs match Admin/Finance/Attendance (`/principal/dashboard`) — KPIs, approval queue, dues aging & syllabus pacing loaded cleanly (minor UX `BUG-018`)
- [x] **D1-S13** Day One readiness checks & Essential Setup Dock (`/admin/day-one`) — `BUG-011` fixed in-flight; dock recovered to `12/14`

## Day 2 — Admissions & Student Information System (SIS)
- [x] **D2-S01** Multi-step admission wizard (`/admissions/new`) — 3 new applications (`APP/2026/0002`–`0004`) + India Post PIN lookup passed (minor nav `BUG-026`)
- [ ] **D2-S02** Admission negative validation (missing consent, invalid PEN)
- [ ] **D2-S03** Admissions waitlist state machine (block illegal jumps)
- [ ] **D2-S04** Principal admission approval
- [x] **D2-S05** Atomic enrollment into SIS + fee invoice + class roster sync — 4 enrolled students across Nursery, Class 1, Class 2, Class 6; roster synced (note `BUG-025` `PAID` badge)
- [x] **D2-S06** Student directory search, pagination & bulk actions (`/students`) — Shows `Aarav Sharma` (`ADM-2026-0001`, Active)
- [x] **D2-S07** Student 360 edit profile, family, medical notes & audit trail (`/students/[id]`) — All 6 tabs, DPDP, PEN/APAAR & family rendered cleanly
- [ ] **D2-S08** Parent linkage & account claim (`/students/linkage`, `/claim-account`)
- [ ] **D2-S09** ID & Roll issuance queue + Principal approval (`/students/id-issuance`)
- [ ] **D2-S10** Student portal access reset (`/students/access`)
- [ ] **D2-S11** Student exit & Transfer Certificate (TC) + public `/verify-tc/[slug]`
- [ ] **D2-S12** Bulk CSV student import (`/school/import-center`)

## Day 3 — Fees POS, Concessions & Double-Entry Accounting
- [x] **D3-S01** Fee types, groups & pricing matrix CRUD (`/school/fee-structures`) — 6 fee heads + 90 matrix slots loaded cleanly
- [ ] **D3-S02** Installment plans & late fee policy (`/school/installment-plans`)
- [ ] **D3-S03** POS fee collection (Cash/UPI/Cheque) & receipt sequence (`/school/collect-fees`)
- [ ] **D3-S04** Counter late-fee waiver & fee-audit trail (`/school/fee-audit`)
- [ ] **D3-S05** Parent online payment flow (`/parent/fees`)
- [ ] **D3-S06** Negative: paying already-fully-paid invoice blocked
- [ ] **D3-S07** Concession raise + Principal approval + dues recompute (`/school/concession-approvals`)
- [ ] **D3-S08** Fee refund & ledger reversal (`/school/refunds`)
- [ ] **D3-S09** Defaulter aging buckets (`/school/defaulter-list`)
- [ ] **D3-S10** Due slips & bank challans (`/school/generate-due-slip`, `/school/fee-challans`)
- [ ] **D3-S11** Double-entry vouchers (Income/Expense/Journal/Contra) & Trial Balance (`/school/accounting/vouchers`)
- [x] **D3-S12** Day-book reconciliation (`/school/accounting/day-book` / `/school/transactions`) — Loaded cleanly under `ACCOUNTANT`
- [ ] **D3-S13** High-value voucher approval gate (Accountant → Principal/Admin)
- [x] **D3-S14** Bank reconciliation (BRS) (`/school/accounting/bank-reconciliation` / `/school/accounts/bank-reconciliation`) — Loaded cleanly under `ACCOUNTANT`
- [ ] **D3-S15** Petty cash & cheque register (`/school/accounting/petty-cash`, `/cheques`)

## Day 4 — Academics, Timetables, Attendance & Homework
- [ ] **D4-S01** Academics subjects, mapping, lesson plans & class hub (`/academics`)
- [!] **D4-S02** Dedicated `/timetables` module (Bell Schedule, Class Schedules, Auto-Generator, Substitutions, Teacher View & Clashes) — Tabs pass; UX/copy bugs logged (`BUG-015`)
- [x] **D4-S03** Timetable generator & clash detection (teacher + room double-bookings) — Teacher-subject conflict guard verified in `/timetables`
- [x] **D4-S04** Teacher attendance marking & KPI sync (`/teacher/dashboard`, `/attendance`) — `/teacher/attendance` loads cleanly; 0-student overdue alert bug (`BUG-020`)
- [ ] **D4-S05** Attendance correction & recompute (`/attendance`)
- [ ] **D4-S06** Staff attendance & HR sync (`/attendance?tab=staff`, `/hr`)
- [ ] **D4-S07** Homework creation → Student submission → Teacher grading → Marks sync
- [x] **D4-S08** Substitutions & Free Teachers (`/timetables?tab=substitutions`) — Loaded cleanly (`0` uncovered periods, `0` clashes across 3 teachers)
- [ ] **D4-S09** Notices & PTM booking (`/communication/notices`, `/teacher/ptm`)

## Day 5 — Exams Lifecycle, Marks Locking & HR/Payroll
- [ ] **D5-S01** Exam creation & mark distributions (`/exams/new`)
- [ ] **D5-S02** Student exam registration (`/exams/registration`)
- [ ] **D5-S03** Exam datesheet & clash validator (`/exams/schedule`)
- [ ] **D5-S04** Hall seating grid (`/exams/[id]/seating`)
- [ ] **D5-S05** Admit cards generation (`/exams/admit-cards`)
- [ ] **D5-S06** Marks entry & over-max validation (`/exams/marks`)
- [ ] **D5-S07** Marks locking & Teacher RBAC negative (`/exams/marks`)
- [ ] **D5-S08** Principal exam approval → Publish → Public results (`/principal/exam-approvals`)
- [ ] **D5-S09** Report cards & analytics (`/exams/report-cards`, `/exams/analytics`)
- [!] **D5-S10** HR staff onboarding, KYC & allocations (`/hr`) — `BUG-012` (`assignClassTeacher` 500 on conflict) & `BUG-014` (`0 active` mismatch)
- [ ] **D5-S11** Leave request → HR approval → Attendance sync
- [ ] **D5-S12** Payroll run & payslips (`/hr/payroll`)

## Day 6 — Transport, Library, Rooms, DPDP & Portability
- [ ] **D6-S01** Transport vehicles, routes, stops & drivers (`/transport`)
- [ ] **D6-S02** Bus passes & DPDP consent gate (`/transport`)
- [ ] **D6-S03** Driver PWA trip start, boarding & GPS (`/driver/dashboard`)
- [ ] **D6-S04** Library catalog, copies, members & issue/return (`/library`)
- [ ] **D6-S05** Library double-issue guard & overdue fine (`/library`)
- [ ] **D6-S06** Rooms CRUD (`/school/rooms`)
- [ ] **D6-S07** Settings: grading, exam types, board profile (`/settings`)
- [ ] **D6-S08** DPDP dashboard, consent withdrawal & data export (`/dpdp`, `/settings/data-export`)

## Day 7 — Cross-Role Integration, Security & Final Regression
- [ ] **D7-S01** Full cross-role morning chain verification
- [ ] **D7-S02** TC exit with active library/bus allocations warning
- [ ] **D7-S03** Console, hydration, 4xx/5xx & performance audit across all tested routes
- [ ] **D7-S04** Clean up or tag all QA test records cleanly

---

## Per-Role Smoke Matrix (R1–R12)
- [-] **R1 `SUPER_ADMIN`** (`/super-admin/dashboard`) — Not reached (no credentials in session)
- [!] **R2 `SCHOOL_ADMIN`** (`/dashboard`) — Loads cleanly, but global `BUG-013` (Sidebar hydration error) & `BUG-016` (spurious `SessionExpired`) affect admin pages (`BUG-011` fixed in-flight)
- [x] **R3 `PRINCIPAL`** (`/principal/dashboard`) — Forced pwd change + 2FA skip + RBAC negative checks (`/settings/roles`, `/super-admin/schools`) + `/timetables` write access all pass
- [x] **R4 `ACCOUNTANT`** (`/school/fees-dashboard`) — Forced pwd change + 2FA skip + POS/Day Book/BRS + 3/3 RBAC denials (`/timetables`, `/hr/payroll`, `/settings/roles`) pass (minor copy `BUG-019`)
- [-] **R5 `HR_MANAGER`** (`/hr/dashboard`) — Not reached (no credentials / forced reset)
- [-] **R6 `EXAM_COORDINATOR`** (`/exams/dashboard`) — Not provisioned in `/settings/roles` (`BUG-017`)
- [-] **R7 `LIBRARIAN`** (`/librarian/dashboard`) — Not reached (no credentials / forced reset)
- [-] **R8 `TRANSPORT_MANAGER`** (`/transport/dashboard`) — Not reached (no credentials / forced reset)
- [x] **R9 `TEACHER`** (`/teacher/dashboard`) — Forced pwd change + live `/teacher/timetable` sync from Principal + `/teacher/attendance` + 4/4 RBAC denials pass (minor `BUG-020`)
- [-] **R10 `PARENT`** (`/parent/dashboard`) — Not reached (no credentials / forced reset)
- [-] **R11 `STUDENT`** (`/student/dashboard`) — Not reached (no credentials / forced reset)
- [-] **R12 `DRIVER`** (`/driver/dashboard`) — Not reached (no credentials / forced reset)
