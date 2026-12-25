# SchoolMitra (Edu_core) — Standalone 3-Repo Handoff & Operating Guide

**Generated:** 2026-12-26  
**Purpose:** Single self-contained reference to open a fresh Antigravity window directly on the 3 standalone repositories (`educore-data`, `educore-backend`, `educore-frontend`) and continue feature development, versioning, security enforcement, and GitHub releases cleanly.

---

## 1. Repository Topology & Verified Baseline

All 3 standalone private repositories are **100% synced (0 missing source files, SHA-256 verified)** from the monorepo at `v11.72.5` / `prod-ready-v8`.

| Repository | Visibility | GitHub Account / Owner | Local Path | Latest Synced Commit / Tag |
| --- | :---: | --- | --- | --- |
| **`Edu_core`** (monorepo archive/reference) | Public | `cascadetechnologiesbackend-ship-it` | `V:\Cascade\2026\Edu_core` | `5b815232` (`tag: v11.72.6`, `prod-ready-v8` at `120da772`) |
| **`educore-data`** (`database/`) | **Private** | `cascadetechnologiesbackend-ship-it` | `V:\Cascade\2026\educore-data` | `51cee4e4` (`v11.72.5`) |
| **`educore-backend`** (`backend/`) | **Private** | `cascadetechnologiesbackend-ship-it` | `V:\Cascade\2026\educore-backend` | `09a174b1` (`v11.72.5`) |
| **`educore-frontend`** (`frontend/`) | **Private** | `cascadetechnologiesbackend-ship-it` | `V:\Cascade\2026\educore-frontend` | `3e8b2f6a` (`v11.72.5`) |

> [!IMPORTANT]
> **GitHub CLI Auth Gotcha (`gh`):** Two accounts are logged into `gh` on this machine:
> - `siva0704` (default active) — **cannot** see or push to the 3 private `educore-*` repos (`Repository not found`).
> - **`cascadetechnologiesbackend-ship-it`** — owns all 3 private repos.
>
> Always switch before pushing/pulling the private standalone repos:
> ```powershell
> gh auth switch --user cascadetechnologiesbackend-ship-it
> git -c credential.helper= -c credential.helper="!gh auth git-credential" push origin main
> ```
> If HTTPS returns transient `HTTP 408` / reset on large pushes, retry with `-c http.postBuffer=524288000 -c http.version=HTTP/1.1` (or push in chunks of ~16 commits).

---

## 2. Governing Product Charter & Four Laws

Every feature, screen, API, and migration must obey the **SchoolMitra Product Destination Charter** (`docs/product-destination-charter.json`):

- **Destination Sentence:** *"One real school, 500–2000 students, one board, one state, runs one full academic term entirely on SchoolMitra: zero Excel registers, zero untracked phone calls, fee cycle closed monthly, attendance under four minutes per section, exams conducted end to end with published results — and the school renews and refers another school."*
- **The Four Laws:**
  1. **Every screen is a job, not a dataset** (H1 names the job).
  2. **Every workflow ends in a finished state** (user sees done + next action).
  3. **The school's calendar defines the roadmap** (admissions, fee day, exams, rollover).
  4. **Money and children are sacred — audit everything, fabricate nothing.**
- **Zero-Clutter High-Intent Invariant:** No card renders unconditionally on role dashboards/PWA feeds. Calm state renders only identity/date/today strip.
- **Strict Click Budgets:** Primary workflows complete in 2–4 taps.
- **DPDP Act 2023 & Bilingual Dignity:** Support English + Hindi (+ Kannada on Parent APAAR consent) with zero shame words.
- **Apple HIG UI/UX Standards:** Soft-tinted deterministic monogram avatars, calm Title Case labels (no shouting ALL-CAPS enums), role-aware universal `‹ Back` button (`useSmartBack.ts`), portaled `SpotlightTourOverlay` (`document.body`, `z-[90]`/`z-[95]`), and full dark/light theme parity.

---

## 3. Non-Negotiable Architecture, Security & Coding Rules

### A. Strict 3-Tier Separation
- **`educore-data`:** Drizzle ORM schemas, migrations (`0098`, `0099`, ...), RLS policies, `withTenant(schoolId)`, least-privilege role `schoolmitra_app` (`NOSUPERUSER`, `NOBYPASSRLS`). Zero Fastify/Next.js imports.
- **`educore-backend`:** Fastify HTTP/tRPC server (`dist/server.js`) + BullMQ worker (`dist/worker.js`), domain services, PDFs, S3, SMS/Email/Push, PQC crypto. Zero `next/*` or React DOM UI imports.
- **`educore-frontend`:** Next.js 14 App Router UI & 7 Role PWAs (`ADMIN`, `PRINCIPAL`, `ACCOUNTANT`, `HR_MANAGER`, `LIBRARIAN`, `TRANSPORT_MANAGER`, `EXAM_COORDINATOR`, `TEACHER`, `PARENT`, `STUDENT`, `DRIVER`, `SUPER_ADMIN`). Zero DB/Redis/S3/encryption keys in frontend `.env`.

### B. Security, Cryptography & Fail-Closed Production Policies
- **Session JWT:** Compact `HS512` (`AUTH_SECRET`, identical in backend & frontend, `>= 64` bytes recommended; legacy `HS256` accepted for backward compatibility). Never put `ML-DSA-65` signatures inside cookies (4 KB browser limit).
- **PII at Rest:** AES-256-GCM (`v2`/`v3`) using `ENCRYPTION_KEY` / `ENCRYPTION_KEYRING` + keyed HMAC search hashes. Never store plaintext student/parent/staff names, DOBs, Aadhaar numbers, or phones.
- **`mobileSearchHash` Invariant:** Every `users` insert/update with a mobile number **must** write `mobileSearchHash: computeMobileSearchHash(mobile)`. Verified across `accountService`, `admissionsService`, `hrService`, `rolesStewardshipService`, `parentLinkage`, `studentAccess`, `transportService`, `bulkImportResilience`, `importExportProcessor`, and `importCenterService`.
- **Post-Quantum Cryptography (PQC):**
  - S3 object cipher (Pass 2): Hybrid `X25519 + ML-KEM-768` (`PQC_OBJECT_ENCRYPTION_ENABLED=true|false`). Avatars (`/persons/`, `/avatars/`) remain on direct presigned S3 SSE-KMS URLs; encrypted PDFs/docs stream decrypted through `/api/files?key=...` with `Cache-Control: no-store, private`.
  - Document/manifest signatures: Hybrid `Ed25519 + ML-DSA-65` over SHA-512 digest. QR codes hold short URL + digest only.
  - PEM env vars (`PQC_X25519_PRIVATE_KEY_PEM`, `PQC_ED25519_PUBLIC_KEY_PEM`, `PQC_ED25519_PRIVATE_KEY_PEM`) must be single-line double-quoted strings with literal `\n` escapes.
- **Zero In-Memory Auth/OTP State in Production:**
  - All OTPs, reset tokens, resend cooldowns, and hourly caps use the shared Redis-first `backend/src/lib/security/ephemeralStore.ts`.
  - In `NODE_ENV=production`, **fail closed** (throw on missing/disconnected Redis, S3, SMS, Email, `AUTH_SECRET`, `ENCRYPTION_KEY`, `IMPERSONATION_SECRET`, `BACKEND_INTERNAL_URL`, `NEXT_PUBLIC_APP_URL`, or `CORS_ORIGIN`). Never add `!process.env.CI` bypasses or `127.0.0.1` / `localhost:3002` prod fallbacks.
- **Zero Mocks / Zero Fabricated Data:**
  - `docs/production-readiness-mock-audit.md` is at **PASS (0 P0 / 0 P1 / 0 P2 remaining)**.
  - Never add fake GPS fallbacks, sample statement buttons, demo SMS/Email short-circuits in production, or hardcoded KPI/chart arrays.
- **Next.js 14 Layout Rule (Webpack Safety):**
  - Do **not** use `next/dynamic(...)` inside layout shell components (`Header.tsx`, `PwaHeader.tsx`, `Sidebar.tsx`, `AdminShell.tsx`) — use static imports to avoid Next.js 14 orphaned chunk `TypeError: Cannot read properties of undefined (reading 'call')` crashes.
- **Double-Entry Accrual Accounting:**
  - Invoice generation must post `DR 1200 Student Receivable / CR 4000 Fee Revenue` via `postFeeInvoiceAccrualVoucher()` inside `withTenant()`. Fee collection posts `DR Cash/Bank / CR 1200 Student Receivable`. Keep Trial Balance, Income & Expenditure, and Balance Sheet tying out to `0.00` delta.
- **UDISE+ / PEN / APAAR Compliance:**
  - School UDISE: 11 digits; PEN: 11 digits; APAAR: 12 digits (requires valid PEN). Never store full plaintext Aadhaar; never fabricate IDs.
- **Defense-in-Depth RBAC:**
  - Enforce RBAC in middleware, server layouts, **and** disallowed page components (`PARENT` restricted to 5 linked-ward `/student/*` routes, blocked directly inside `student/{dashboard,profile,fees,attendance}/page.tsx`).
- **Rate Limiting & Edge Security:**
  - Strip `x-middleware-subrequest` unconditionally at Cloudflare/Nginx before Next.js.
  - Set `TRUST_PROXY_HOPS` (`1` Nginx → Fastify, `2` Cloudflare → Nginx → Fastify); `getClientIp()` uses `req.ip`.
  - Keep `skipOnError: process.env.NODE_ENV !== "production"` on `@fastify/rate-limit`.

---

## 4. Local Development Setup (Standalone Repos)

### Ports
| Service | Local URL | Repo / Source |
| --- | --- | --- |
| Frontend (Next.js 14) | `http://localhost:3002` | `V:\Cascade\2026\educore-frontend` |
| Backend API (Fastify) | `http://127.0.0.1:4000` | `V:\Cascade\2026\educore-backend` |
| Health Check (DB + Redis) | `http://127.0.0.1:4000/api/health` | `educore-backend` |
| PQC Public Manifest | `http://127.0.0.1:4000/api/security/pqc-manifest` | `educore-backend` |
| PostgreSQL | `127.0.0.1:5432` | `educore-data` migrations |
| Redis / Valkey | `127.0.0.1:6379` | required for OTP/rate-limit |
| MinIO (dev S3) | `http://localhost:9000` | allowed in dev CSP only (`NODE_ENV !== "production"`) |

### Package Linking (Current State → Permanent Target)
- **Current (local dev only):** `educore-backend` and `educore-frontend` use untracked NTFS junctions for `node_modules` pointing at `Edu_core`'s workspace store so they run immediately with zero `package.json` edits.
- **Permanent (recommended next ops task):** Publish `@schoolmitra/database`, `@schoolmitra/validators`, and `@schoolmitra/entity-engine` to **GitHub Packages** (`https://npm.pkg.github.com`) under `@schoolmitra`, add a `.npmrc` to `educore-backend` and `educore-frontend`, and switch off junctions completely so each repo does a clean standalone `pnpm install --frozen-lockfile`.

### Commands
```powershell
# educore-data
Set-Location V:\Cascade\2026\educore-data
.\node_modules\.bin\tsc -p tsconfig.build.json

# educore-backend
Set-Location V:\Cascade\2026\educore-backend
node scripts/build.mjs
node --env-file=.env dist/server.js

# educore-frontend
Set-Location V:\Cascade\2026\educore-frontend
node node_modules/next/dist/bin/next dev -p 3002
```

---

## 5. Versioning & GitHub Release Process (Standalone Repos)

### Versioning Policy (SemVer)
- Follow **Semantic Versioning** (`MAJOR.MINOR.PATCH`):
  - `PATCH` (`11.72.x`): Bug fixes, security patches, UI polish, zero breaking contract changes.
  - `MINOR` (`11.73.0`): Backward-compatible features, new routes/modules, additive DB migrations.
  - `MAJOR` (`12.0.0`): Breaking API/schema/auth changes.
- **Milestone Tags:** Cut annotated immutable tags (`prod-ready-v9`, etc.) after full verification gates pass. **Never** force-move an already-pushed tag.
- **Conventional Commits:** `feat(scope):`, `fix(scope):`, `chore(ops):`, `refactor(scope):`, `test(scope):`, `docs(scope):`.

### Strict Multi-Repo Release Order (Zero Downtime)
Always release in this exact order so runtime services never call missing columns or missing endpoints:
1. **`educore-data` first:**
   - Bump version, commit, tag `vX.Y.Z`, push to `main --follow-tags`.
   - Run additive Drizzle migrations using `MIGRATION_DATABASE_URL`, then run `docs/staging-rds-setup.sql` (`schoolmitra_app` grants & `ALTER DEFAULT PRIVILEGES`).
   - Publish `@schoolmitra/database@X.Y.Z` (once GitHub Packages is enabled).
2. **`educore-backend` second:**
   - Update `@schoolmitra/database` / `@schoolmitra/validators` versions if changed.
   - Pass full verification gate (`vitest`, `tsc --noEmit`, `node scripts/build.mjs`, `security:audit-crypto`).
   - Tag `vX.Y.Z`, push to `main --follow-tags`, deploy & restart **both** `dist/server.js` and `dist/worker.js`.
   - Verify `GET /api/health` returns `200` before touching frontend.
3. **`educore-frontend` third:**
   - Pass full verification gate (`tsc --noEmit`, `next lint`, isolated `NEXT_DIST_DIR=.next-verify next build`, delete `.next-verify`).
   - Tag `vX.Y.Z`, push to `main --follow-tags`, deploy & restart `next start`.
   - Run `node scripts/staging-smoke-test.mjs --frontend-url <FE> --backend-url <BE> --pass=1` (and `--pass=2` after flipping `PQC_OBJECT_ENCRYPTION_ENABLED=true`).

### Per-Repo Pre-Release Verification Checklist
- Zero scratch scripts (`*.mjs`/`*.cjs`/`tmp-*`) committed.
- Zero secrets or `.env` files committed.
- `security:audit-crypto` passes (`exit 0`).
- New DB tables cataloged in `packages/entity-engine/src/catalog/entityGraph.ts` with no duplicate keys.
- All new `users` creation/update paths write `mobileSearchHash`.
- New user-facing workflows preserve `data-tour-id` anchors and `en` / `hi` / `kn` parity where applicable.

---

## 6. Key Ops & Reference Artifacts (In `Edu_core`)
- `docs/staging-env-checklist.md` — non-secret tier-by-tier `.env` contract + Pass 0/1/2 cutover.
- `docs/staging-rds-setup.sql` — idempotent `schoolmitra_app` RLS role & grants SQL.
- `docs/staging-nginx-and-pm2.md` — Cloudflare Transform Rule, Nginx reverse proxy (`x-middleware-subrequest` stripped), S3 IAM policy, PM2 `ecosystem.config.cjs`.
- `docs/production-readiness-mock-audit.md` — verified **PASS (0 P0 / 0 P1 / 0 P2 remaining)**.
- `scripts/check-staging-env.mjs` — offline zero-secret pre-flight `.env` validator.
- `scripts/generate-staging-keys.mjs` — CSPRNG secret + single-line `\n`-escaped PQC key generator (`--check` self-test verified).
- `scripts/staging-smoke-test.mjs` — zero-dependency Pass 1 & Pass 2 smoke suite.

---

## 7. Immediate Pending To-Dos (Start Here in the New Window)

1. **Commit the 2 runtime fixes made after splitting** (currently local in both `Edu_core/frontend` and `educore-frontend`):
   - `src/components/layout/Header.tsx` — static import of `ExamCommandSearch` (removed `next/dynamic`).
   - `src/components/layout/PwaHeader.tsx` — static imports of `ExamCommandSearch` & `RoleCommandPalette` (removed `next/dynamic`).
   - `next.config.mjs` — allow `http://localhost:9000` / `http://127.0.0.1:9000` in `img-src` **strictly when `NODE_ENV !== "production"`**.
2. **Copy `AGENTS.md` rules** into each standalone repo so every future Antigravity session inherits them automatically.
3. **Publish `@schoolmitra/{database,validators,entity-engine}` to GitHub Packages** (and add `.npmrc` + GitHub Actions release workflows to each standalone repo) so `educore-backend` and `educore-frontend` install standalone with zero NTFS junctions.
4. **Run Staging Pass 1 & Pass 2 on EC2/RDS** using `check-staging-env.mjs`, `staging-rds-setup.sql`, `staging-nginx-and-pm2.md`, and `staging-smoke-test.mjs`.
5. **Quick feature follow-ups:** Create 1 local `DRIVER` user linked to `BUS-01` for live trip/punch QA; optionally expose `updateBook` / `deleteBook` / `updateMember` buttons in `LibraryClientTabs.tsx`.

---

## 8. Copy-Paste Starter Prompt for the New Antigravity Window

```markdown
We are now working directly inside the 3 standalone repositories:
- `V:\Cascade\2026\educore-data` (`@schoolmitra/database`)
- `V:\Cascade\2026\educore-backend` (`@schoolmitra/backend`)
- `V:\Cascade\2026\educore-frontend` (`@schoolmitra/frontend`)

Read `V:\Cascade\2026\Edu_core\docs\STANDALONE_REPOS_HANDOFF.md` in full first and follow every rule, security invariant, and release-order policy strictly.
Remember:
- Use `gh auth switch --user cascadetechnologiesbackend-ship-it` before pushing to these 3 private repos.
- Keep zero mocks/demo fallbacks in production, enforce `withTenant`/`NOBYPASSRLS`, keep `mobileSearchHash` synced, keep `ephemeralStore.ts` Redis-first fail-closed in prod, and avoid `next/dynamic` inside layout components.
- Start by confirming `git status --short` across all 3 repos and committing the pending `Header.tsx`, `PwaHeader.tsx`, and `next.config.mjs` fixes on `educore-frontend`.
```
