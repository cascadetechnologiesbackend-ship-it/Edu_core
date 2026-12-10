# SchoolMitra (`Edu_core`) — The Operating System for Indian K–12 Schools

> **Enterprise-grade, multi-tenant School Operating System (Nursery through Class 12)** engineered around finishable daily school operations, Apple HIG frosted-glass UX, double-entry financial accounting, statutory **DPDP Act 2023** compliance, and zero-trust PostgreSQL Row-Level Security.

---

## 1. Vision & Mission

### Vision
> *"One real school, 500–2,000 students, one board, one state, runs one full academic term entirely on SchoolMitra: zero Excel registers, zero untracked phone calls, fee cycle closed monthly, attendance under four minutes per section, exams conducted end to end with published results — and the school renews and refers another school."*

### Mission
Schools do not buy software menus or passive data tables — they buy **finished days**:
- **Fees collected and reconciled by 3:00 PM** with zero cash-drawer drift.
- **Classroom attendance marked in under 4 minutes per section** (even offline).
- **Monthly ledgers closed in under 4 hours** with verified double-entry invariants.
- **Examinations conducted end-to-end** from datesheet and seating grids to locked marks and published report cards.
- **Parents and students informed in real time** via bilingual (`English` / `हिन्दी`) PWAs without a single untracked phone call to the school office.

### The Four Governing Laws
Derived from [`docs/product-destination-charter.json`](docs/product-destination-charter.json) and [`docs/product/`](docs/product/destination.md):
1. **Every screen is a job, not a dataset** — Every workspace prioritizes actionable queues and completion states over raw CRUD grids.
2. **Every workflow ends in a finished state** — Users see explicit, verifiable outcomes (e.g., *"Attendance saved: 38/38"*, *"Day One Cockpit: 8/8 checks live"*) and their next action.
3. **The school's calendar defines the roadmap** — Admissions, Fee Day, Exam Season, and Academic Year Rollover anchor every operational surface.
4. **Money and children are sacred — audit everything, fabricate nothing** — Immutable audit logs, double-entry ledger locks, encrypted PII, and zero fabricated fallbacks.

### North Star Operational Targets
| Operational Metric | Target | In-Product Surface |
| :--- | :--- | :--- |
| **Section Attendance Marking** | `< 4 minutes` | Teacher PWA `AttendanceWorkbench` (exceptions-first roll call) |
| **Daily Fee Reconciliation** | `95%+ by 3:00 PM` | POS Counter Terminal & Fee Day Dashboard |
| **Month-End Ledger Close** | `< 4 hours` | Accountant Workspace & Double-Entry Reporting Suite |
| **New School Onboarding** | `1 working day` | `/onboard` Wizard + Day One Cockpit (`/(admin)/admin/day-one`) |
| **Parent Fee Checkout** | `< 90 seconds` | Parent PWA Fee Card + Razorpay / UPI Checkout |

---

## 2. System Architecture

SchoolMitra is structured as a **Turborepo + pnpm** TypeScript monorepo (`Node >= 20`, `pnpm 9.7.0`):

```text
├── frontend/                     # Next.js 14 App Router (React 18, Server Actions, API Routes, Role PWAs)
├── backend/                      # Domain engines, tRPC v11 routers, 18 BullMQ/Valkey workers, PDF/Excel engines
├── database/                     # Drizzle ORM (24 schema modules / 217 tables), 97 SQL migrations, RLS & seeders
├── packages/
│   ├── entity-engine/            # 225-table ENTITY_GRAPH (13 domains), <5ms Query NER, DPDP PII Scanner/Redactor
│   ├── dpdp/                     # DPDP Act 2023 engine (13 consent purposes, OTP consent, retention scheduler, audit writer)
│   ├── domain-events/            # Typed transactional outbox event contracts (backed by domain_events table)
│   ├── validators/               # Shared Zod contracts, 12-role RBAC matrix, STEWARD_ARCHETYPES, route guards
│   ├── eslint-plugin-schoolmitra/# Custom AST rules enforcing requireAuth() on every "use server" action
│   └── i18n/                     # Shared localization dictionaries (English & Hindi)
└── docs/
    ├── manuals/                  # Architecture, DevOps, Core Modules, Engineering SOPs, Operations Manuals
    ├── product/                  # Product thesis, destination charter, personas, 10-journey map, metrics
    └── release-evidence/         # Empirical verification logs and security audit trails
```

### Core Architectural Pillars
- **Zero-Trust Multi-Tenancy & Fail-Closed RLS**: Every tenant query executes inside `withTenant(schoolId, tx)` (`backend/src/lib/tenant.ts`), switching PostgreSQL to the non-owner `schoolmitra_app` role and setting an HMAC-SHA256 signed `app.current_school_id` session context enforced by database Row-Level Security policies.
- **Deterministic Entity Engine (`packages/entity-engine`)**:
  - **Entity Graph**: Catalogs **225 tables** across **13 domains** (`CORE_IDENTITY`, `ACADEMICS`, `STUDENTS_LIFECYCLE`, `ADMISSIONS`, `ATTENDANCE`, `EXAMINATIONS`, `FEES_FINANCE`, `HR_STAFF`, `TRANSPORT`, `COMMUNICATION`, `DPDP_PRIVACY`, `INVENTORY_FACILITIES`, `SUPERADMIN_OPS`) with topological dependency sorting and PII metadata.
  - **Zero-LLM Omnibox Query NER**: Pure client-side parser (`parseOmniboxQuery`, `< 5ms`, Devanagari numeral folding) extracting `CLASS_SECTION`, `EXAM_NAME`, `SUBJECT`, `FEE_HEAD`, `BUS_ROUTE`, `DATE_TEMPORAL`, and `ACTION_INTENT` for instant command-palette navigation.
  - **DPDP PII Scanner & Redactor**: Verhoeff-verified Aadhaar, PAN, Luhn-verified cards, IFSC, Passport, Voter ID, UPI VPA, and SPDI detection/masking.
- **DPDP Act 2023 & Field-Level Cryptography**: AES-256-GCM authenticated encryption (`v2:keyId:iv:tag:ciphertext`) for PII at rest, HKDF-SHA256 blind indexes for exact search, 13 statutory consent purposes, automated retention workers, and immutable tenant/platform/fee audit logs.
- **Double-Entry Financial Accounting**: Real-time Chart of Accounts, `FOR UPDATE` pessimistic row locking, idempotency keys, Razorpay settlement reconciliation, and voucher/year-end approval gates.
- **Async Domain Event Spine**: Transactional `domain_events` outbox + **18 BullMQ/Valkey workers** (`backend/src/workers/`) handling fee reminders, late-fee automation, report card PDFs, hall tickets, timetable generation, waitlist promotion, DPDP retention, and full-school exports.

---

## 3. School Operations UI/UX Architecture

The SchoolMitra UI is engineered around **Apple Human Interface Guidelines (HIG)**, **Zero-Clutter Role Feeds**, and **Strict Click Budgets (2–4 taps)** across both desktop operations and mobile PWAs.

### Design System & Visual Material (`frontend/src/app/globals.css`, `tailwind.config.ts`)
- **Neutral Apple Surface System (Zero Navy Slate)**:
  - **Light Mode**: Warm neutral canvas (`#F0F0F5`), elevated cards (`#FAFAFC` / `#FFFFFF`), and `#F2F2F7` sidebar rails.
  - **Dark Mode**: True Black OLED canvas (`#000000`) with `#1C1C1E` / `#2C2C2E` elevated surfaces for crisp contrast in classrooms and low-light environments.
- **Frosted Glassmorphism & Tactile Ergonomics**:
  - `.glass-frosted`, `.glass-nav`, `.glass-dock`, `.glass-sheet`, and `.header-fabric` materials with dynamic hardware detection (automatically stepping down heavy `backdrop-filter` blurs on low-memory devices).
  - **iOS-Grade CTA System**: `.ios-cta-primary`, `.ios-cta-secondary`, and `.ios-cta-destructive` enforce `44px` minimum touch targets, `12px` rounded geometry, `touch-action: manipulation`, and `scale(0.97)` tactile press feedback.
  - **Single-Intention Semantic Tokens**: Dedicated color tokens for Interactive (`#007AFF` / `#0A84FF`), Money In (`#34C759`), Money Owed (`#FF3B30`), Attention (`#FF9500`), Provisional (`#FFCC00`), and Examinations (`#5856D6`).
  - **Bilingual Typography**: `Inter` + `SF Pro` paired with `Noto Sans Devanagari` and `JetBrains Mono` (`tabular-nums`) for aligned financial figures and Hindi/English UI switching.

### Operational Shell & Command Navigation
- **Desktop & Tablet Operations (`AdminShell`, `Sidebar`, `Header`)**:
  - Fail-closed role navigation generated strictly from `ROLE_CONFIGS[role].navItems` with intent-based route prefetching and collapsible rail state.
  - Sticky `.header-fabric` bar featuring breadcrumb trails, notification bell with Web Push triggers, light/dark toggle, and `[DEMO DATA]` environment guardrails.
  - **Role-Scoped `cmdk` Omniboxes**: `CommandPalette` (`⌘K` / `/`), `FinanceCommandPalette` (`Alt+G`), `ExamCommandSearch`, and `RoleCommandPalette` for instant keyboard-first navigation to any class, student 360 profile, ledger, or exam schedule.
- **Mobile Operations (`MobileBottomNav` & PWA `BottomNav`)**:
  - Thumb-zone floating `.glass-dock` navigation bars preserving multi-ward `?studentId=` context and `44px` tap targets.
  - **Role-Targeted `AppUpdateToaster`**: Lightweight `GET /api/version` polling + Service Worker `SKIP_WAITING` lifecycle that delivers frosted-glass update prompts strictly to targeted roles (`UPDATE_TARGET_ROLES`) without disrupting active classroom or counter sessions.

### Zero-Clutter PWAs & Offline Resilience
- **Calm-State Role Feeds**: Teacher, Parent, and Student home feeds render **only what matters today** — displaying a peaceful *Today Strip* when no pending actions exist, and pausing background polling during night quiet hours (`21:30–06:30`).
- **Offline-First Classroom & Student Sync**:
  - Privacy-hardened Service Worker (`schoolmitra-v4` in `frontend/public/sw.js`) caches static assets and session-scoped exam sheets/admit cards while strictly excluding general API responses and purging caches on `CLEAR_AUTH_CACHE`.
  - **Teacher Offline Attendance (`offlineAttendanceQueue.ts`)**: Caches today's section rosters in IndexedDB (`edu_core_offline_db`) and replays idempotent roll-call submissions automatically when connectivity returns.
  - **Student Offline Homework Queue (`studentSubmissionQueue.ts`)**: Queues homework submissions in IndexedDB with `localStorage` fallback and syncs automatically on reconnect.

---

## 4. Core Operational Modules & UI Screens

### A. School Administration & Core Operations (`frontend/src/app/(admin)/`)

| Core Module | Primary UI Screens & Routes | Implemented Operational Workflow & UX Highlights |
| :--- | :--- | :--- |
| **Command Center & Day One** | `/dashboard`, `/admin/day-one` | **Today's Operational Pulse** (unmarked sections, staff on leave, pending substitutions, calendar events) + **Day One Cockpit** computing 8 live database readiness checks with North Star onboarding telemetry. |
| **Admissions & Intake** | `/admissions`, `/admissions/new`, `/admissions/mid-year/new`, `/admissions/entrance`, `/admissions/waitlist`, `/admissions/rte-compliance`, `/admissions/[id]` | Multi-step `AdmissionsWizard` with RTE 25% quota tracking, PEN/APAAR duplicate checks, DPDP consent capture, document & Transfer Certificate (TC) verification queues, and atomic enrollment into active SIS + fee structures. |
| **Student Information (SIS)** | `/students`, `/students/[id]`, `/students/id-issuance`, `/students/linkage`, `/students/access`, `/students/[id]/exit` | Cursor-paginated directory (`useDeferredValue` search), **Student 360** unified profile, ID card issuance queue, parent/student account claim linkage (`/claim-account`, `/claim-student-account`), class history, and TC exit workflow with public `/verify-tc/[schoolSlug]` verification. |
| **Academics & Timetable** | `/academics`, `/academics/classes/[classId]`, `/academics/setup/bell-schedule`, `/academics/timetable/generator`, `/academics/substitutions`, `/academics/rollover` | `AmsHubClient` & `ClassHubClient` per-class command hubs, `SetupProgressBar`, `NextBestAction` nudges, class-wise bell schedules, academic calendar, automated timetable generator with side-by-side run comparison (`/compare/[runId]`), teacher substitutions, and year-end academic rollover. |
| **Attendance Ops** | `/attendance` | Unified tabbed Student & Staff Attendance manager displaying **Marked Today vs. Pending Today** KPIs with bulk section marking. |
| **Fee Collection & POS** | `/school/fees-dashboard`, `/school/collect-fees`, `/school/due-fees`, `/school/defaulter-list`, `/school/fee-challans`, `/school/concession-approvals`, `/school/refunds` | **POS Counter Terminal** (`/school/collect-fees`) with instant student/recent lookup, multi-invoice settlement, Cash/Cheque/NEFT/UPI QR & Razorpay checkout, concession/late-fee adjustments, **80mm thermal receipt printing**, and aging-bucket defaulter queues. |
| **Tally-Grade Accounting** | `/school/accounting/dashboard`, `day-book`, `ledgers`, `sub-ledgers`, `vouchers`, `bank-reconciliation`, `budgets`, `cheques`, `cost-centres`, `petty-cash`, `vendors`, `reports/*`, `year-end-closing` | Full double-entry financial suite featuring Trial Balance, Income & Expenditure, Balance Sheet, Receipts & Payments, Concession audit reports, Bank Reconciliation (BRS), and Principal/Admin-gated voucher approvals & fiscal year-end closing. |
| **Examinations Suite** | `/exams/dashboard`, `registration`, `schedule`, `[id]/seating`, `admit-cards`, `marks`, `results`, `report-cards`, `analytics` | Six-stage examination lifecycle: board term planning, registration & subject enrollments, datesheet scheduling, interactive **hall seating grid** (`seating/grid/[scheduleId]`), admit card generation, locked marks entry & import, public results portal (`/s/[slug]/results`), and PDF report cards. |
| **HR, Payroll & Governance** | `/hr`, `/hr/payroll`, `/hr/staff/[id]`, `/settings/roles`, `/dpdp`, `/school/import-center`, `/settings/data-export` | Staff directory, KYC onboarding document vault, payroll runs, **Stewardship Studio** (`AppointStewardSheet` for Principal & HR Manager appointment with `Role@<last4>` temp passwords + SMS/WhatsApp dispatch), DPDP rights/breach console, CSV/XLSX bulk import center, and full-school data export. |
| **Transport & Library** | `/transport`, `/library`, `/school/rooms` | Fleet, routes/stops, driver allocation, DPDP-consented student bus passes; cataloged books, barcoded copies, and issue/return logs; campus room/hall capacity management. |

### B. The 12 Role Workspaces & Dedicated PWAs

Every user lands in a strictly RBAC-scoped workspace (`canRoleAccessRoute()` fail-closed deny-before-allow enforcement):

| Role | Workspace / PWA | Landing Route | Primary Operational Screens & Finished Jobs |
| :--- | :--- | :--- | :--- |
| **`SCHOOL_ADMIN`** | Admin Command Center | `/dashboard` | Runs daily operations across Admissions, SIS, Fees, Academics, Attendance, HR, Transport, Library, and Stewardship setup. |
| **`PRINCIPAL`** | Executive Review Console | `/principal/dashboard` | Weekly operational oversight (collections, attendance, syllabus pace), `/principal/exam-approvals`, `/principal/id-issuance`, and `/principal/rollover-approvals`. |
| **`ACCOUNTANT`** | Finance & Ledger Desk | `/accountant/dashboard` | Day-book, ledgers, sub-ledgers, vouchers, bank reconciliation, budgets, cheques, petty cash, fee counter, and trustee financial reports. |
| **`HR_MANAGER`** | HR & Payroll Desk | `/hr/dashboard` | Staff lifecycle, KYC document verification, staff attendance, leave oversight, and monthly payroll processing. |
| **`EXAM_COORDINATOR`** | Examination Controller | `/exams/dashboard` | End-to-end exam scheduling, hall seating allocations, admit cards, marks locking, results publishing, and report cards. |
| **`LIBRARIAN`** | Library Desk | `/librarian/dashboard` | Book cataloging, barcoded copy tracking, member registry, and daily circulation. |
| **`TRANSPORT_MANAGER`** | Fleet & Route Desk | `/transport/dashboard` | Vehicle compliance, route/stop management, driver assignments, and student transit passes. |
| **`TEACHER`** | **Educator PWA** (`emerald`) | `/teacher/dashboard` | **Zero-Clutter Today Feed** (`NowNext`, `AttendanceNow`, `GradingQueue`, `Substitution`, `PTMToday`), **<4-min exceptions-first attendance** (offline-capable), 3-tap homework posting, question bank/paper builder, marks entry, syllabus tracker, and PTM/parent messaging. |
| **`PARENT`** | **Parent Companion PWA** (`indigo`) | `/parent/dashboard` | Multi-ward switcher, **Zero-Clutter Feed** (`TodayStrip`, fees, live bus GPS, attendance alerts, homework/classwork recaps, report cards, admit cards), **<90s UPI/Razorpay fee payment**, leave notes, and DPDP consent/rights center. |
| **`STUDENT`** | **Student Companion PWA** (`indigo`) | `/student/dashboard` | Bilingual (`EN`/`HI`) daily due-today feed, **3-tap homework submission** (with offline queue), timetable grid, published marks & attendance, syllabus tracker, and school notices. |
| **`DRIVER`** | **Transit Driver PWA** (`amber`) | `/driver/dashboard` | Assigned route stops manifest, student boarding verification, and live GPS location broadcast. |
| **`SUPER_ADMIN`** | Platform Control Plane | `/super-admin/dashboard` | Multi-tenant school provisioning (`/onboard`, `/platform/schools/new`), board curriculum templates, global announcements, platform audit logs, and audited tenant impersonation. |

---

## 5. Official Documentation & Manuals Suite

Comprehensive technical manuals and operational playbooks are maintained in [`docs/manuals/`](docs/manuals/README.md):
- 🏗️ **[Infrastructure & DevOps Architecture Manual](docs/manuals/01_infrastructure_and_devops_manual.md)** — Cloud hosting, Docker, Render topology, backups, and monitoring.
- 📐 **[System Architecture & Design Patterns Manual](docs/manuals/02_system_architecture_and_design_patterns_manual.md)** — C4 Architecture, Zero-Trust Multi-Tenancy, NextAuth v5, Drizzle ORM, BullMQ, DPDP Act.
- ⚙️ **[Core Modules Deep-Dive Manual](docs/manuals/03_core_modules_deep_dive_manual.md)** — Super Admin, Academics, Admissions, Attendance, Fees, Exams, HR & Payroll.
- 🛠️ **[Engineering Team Handbook & SOPs](docs/manuals/04_engineering_team_handbook_and_sops.md)** — Developer onboarding, TypeScript rules, Git quality gates, DB migrations, Rollback SOP.
- 👥 **[End-User Operations Manual & Role Playbooks](docs/manuals/05_end_user_operations_manual.md)** — Principal, School Admin, Teacher, Accountant, and Parent PWA playbooks.

---

## 6. Prerequisites & Local Setup

### Requirements
- **Node.js**: `>= 20.0.0`
- **pnpm**: `>= 9.0.0`
- **PostgreSQL**: `>= 15.0`
- **Redis / Valkey**: `>= 7.0`
- **S3-Compatible Object Storage**: AWS S3 or MinIO for local development

### Quickstart
1. **Clone and install dependencies**:
   ```bash
   git clone https://github.com/cascadetechnologiesbackend-ship-it/Edu_core.git
   cd Edu_core
   pnpm install
   ```
2. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
3. **Run database migrations and seed Chart of Accounts**:
   ```bash
   pnpm db:migrate
   pnpm --filter @schoolmitra/database run db:seed-coa
   ```
4. **Start development servers**:
   ```bash
   pnpm dev
   ```
   Web interface available at `http://localhost:3002`.

---

## 7. Environment Contract

| Variable | Description | Required In Production |
| :--- | :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string with SSL | Yes |
| `REDIS_URL` | Redis / Valkey connection URL (`rediss://...`) | Yes |
| `NEXTAUTH_SECRET` | Secret key for JWT session tokens (min 32 bytes) | Yes |
| `ENCRYPTION_KEY` | 32-byte hex/base64 key for AES-256-GCM PII encryption | Yes (Fails fast if missing) |
| `NEXT_PUBLIC_APP_URL` | Canonical portal base URL for SMS/claim links | Yes |
| `AWS_REGION` / `AWS_S3_BUCKET_NAME` | S3 storage region and bucket (plus `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`) | Yes |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Razorpay payment gateway credentials & webhook secret | Yes |
| `SMS_PROVIDER` | `TWILIO`, `MSG91`, `FAST2SMS`, or `MOCK` | Yes |
| `ALLOW_MOCK_SMS_IN_PROD` | Emergency override to allow mock SMS in production | No (Default: `false`) |
| `UPDATE_TARGET_ROLES` | Comma-separated roles for targeted `AppUpdateToaster` prompts | No (Default: `ALL`) |

---

## 8. Database Migrations & Integrity

Migrations are sequentially versioned SQL files located in `database/src/migrations/` (`0000` through `0097`):

```bash
# Verify migration sequence numbering and journal synchronization
pnpm --filter @schoolmitra/database run db:check-migrations

# Execute outstanding forward migrations
pnpm db:migrate

# Seed standard Chart of Accounts
pnpm --filter @schoolmitra/database run db:seed-coa
```

> **Zero-Downtime Migration Rule**: Never perform destructive schema alterations (`DROP COLUMN`, `RENAME COLUMN`) in a single step. All column migrations use additive expansions followed by phased code rollouts.

---

## 9. Verification & Testing

Every change must pass full verification without relaxed or skipped assertions:

```bash
# Run full monorepo type-check across all workspaces
pnpm run type-check

# Run backend unit & integration tests
pnpm --filter @schoolmitra/backend test

# Run frontend server action & component tests
pnpm --filter @schoolmitra/frontend test

# Run bundle budget enforcement check
node frontend/scripts/check-bundle-budgets.mjs

# Run Playwright end-to-end suite (including cross-tenant isolation)
pnpm run test:e2e
```

---

## 10. Production Deployment Flow

Production infrastructure is declared in `render.yaml`:
1. **Build Step**: Packages are built in non-mutating mode (`pnpm run build`). No database migrations run during build.
2. **Pre-Deploy Step**: Runs migrations and seeds Chart of Accounts in isolation:
   ```bash
   pnpm --filter @schoolmitra/database run db:migrate && pnpm --filter @schoolmitra/database run db:seed-coa
   ```
3. **Multi-Service Topology**:
   - `educore-web`: Next.js web application server.
   - `educore-finance-worker`: Dedicated BullMQ worker processing fee rollups, reminders, and payment reconciliations.
   - `educore-retention-worker`: DPDP Act retention and consent withdrawal worker.
4. **Health & Version Probes**:
   - `/api/health`: Liveness and readiness check (PostgreSQL, Valkey/Redis, commit tracking).
   - `/api/version`: Zero-DB version & role-targeted update payload (`Cache-Control: no-store`).

---

## 11. License & Compliance

Confidential and Proprietary. All rights reserved. Engineered in compliance with India's **Digital Personal Data Protection (DPDP) Act 2023** statutory obligations for educational institutions handling minor data.
