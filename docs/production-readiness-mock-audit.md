# Pre-Production Data Integrity & Zero-Mock Audit

**Audit Date:** 2026-12-25  
**Base Commit:** `3b178749` (`origin/main`)  
**Mode:** Strictly Read-Only (Zero application code modified during audit)  
**Scope:** `database/src/`, `packages/`, `backend/src/`, `frontend/src/` (excluding `__tests__/`, `*.test.*`, `*.spec.*`, `e2e/`)

---

## 1. Executive Readiness Score

**Status: PASS (0 P0 / 0 P1 / 0 P2 remaining — remediated & verified)**

| Severity | Found | Remaining | Status |
| --- | :---: | :---: | --- |
| **P0 Blocker** | 3 | **0** | All remediated (`ConsentPortalClient` copy, shared Redis-first `ephemeralStore.ts`, `redisConnection.ts`/`rateLimiter.ts`/`http.ts` fail-closed in prod) |
| **P1 High** | 7 | **0** | All remediated (`Load Sample Statement` removed, `/api/demo` deleted, `apiClient.ts` lazy prod throw, `sms.ts`/`email.ts` demo guards scoped to non-prod, `storage.ts` full prod fail-closed, `!process.env.CI` removed from `impersonation.ts`, `localhost:3002` outbound link/CORS fallbacks gated to non-prod) |
| **P2 Cleanup** | 4 | **0** | All remediated (dead `DEMO_BOARDS`/`DEMO_ROLE_CARDS` + mojibake removed, landing CTA renamed to `"Sign In to School Portal"`, `SubstitutionCard` checkbox wired, root `reset-db.mjs` deleted) |

**Verification Evidence (Post-Fix):**
- `prodFailClosedHardening.test.ts`: **6/6 passed**
- `mobilePasswordReset.test.ts`: **2/2 passed**
- `parentDigitalConsent.test.ts`: **5/5 passed**
- `pnpm --filter @schoolmitra/backend run type-check && build`: **0 errors** (`dist/server.js`, `dist/worker.js`)
- `pnpm --filter @schoolmitra/frontend run type-check && lint`: **0 errors**
- `pnpm run security:audit-crypto`: **PASSED** (`exit 0`)
- Isolated `NEXT_DIST_DIR=".next-verify"` production build: **226/226 pages compiled**

*(Note: `mobilePasswordResetService.ts` and `parentDigitalConsentService.ts` remain safe for local dev/test via `ephemeralStore.ts` bounded fallback and fail closed in `NODE_ENV=production` without Redis/Valkey.)*

**Clean Highlights:**
- **0** `TODO` / `FIXME` / `STUB` / `HACK` / `"Lorem ipsum"` / `"Coming soon"` / `"not implemented"` in live handlers.
- **0** hardcoded KPI/chart series or silent `catch` blocks returning fake data arrays.
- **0** hardcoded `schoolId` UUIDs or `srividya` strings in `backend/src/`, `database/src/`, or `packages/`.
- **0** runtime imports from `seed/` scripts.
- **0** rendered demo quick-login buttons or pre-filled passwords on `/login`.
- **0** hardcoded OTP bypass checks (`000000`, `123456`, `999999`) — all OTPs use `crypto.randomInt` + `timingSafeEqual`.
- `pnpm run security:audit-crypto`: **PASSED** (`exit 0`).

---

## 2. Module-by-Module Matrix

| Module | Scope Audited | Real DB Wired? | Mock / Hardcoded Findings | Empty-State Safe? | Status |
| --- | --- | :---: | --- | :---: | --- |
| **1. Auth, Login & Password Reset** | `/login`, `login-form.tsx`, `mobilePasswordResetService.ts`, `authSessionEdge.ts`, `jwtSecret.ts`, `impersonation.ts` | Yes | **P0-2** in-memory OTP/reset maps; **P1-2** `/api/demo` allowlist; **P1-6** `!process.env.CI` bypass; **P2-1** dead demo arrays & mojibake | Yes | **Blocked (P0)** |
| **2. Super Admin & Onboarding** | `/super-admin/*`, `/onboard`, `platformService.ts` | Yes | No static KPIs/charts; **P1-7** `localhost:3002` invite link fallbacks | Yes | **Conditional** |
| **3. Admin Dashboard & Setup Dock** | `/dashboard`, `/admin/day-one`, `apiClient.ts` | Yes | **P1-3** silent `127.0.0.1:4000` SSR fallback | Yes | **Conditional** |
| **4. Students, Admissions & Compliance** | `/students/*`, `/admissions/*`, `admissionsService.ts` | Yes | **P1-7** `localhost:3002` link fallback (`admissionsService.ts:1359`) | Yes | **Conditional** |
| **5. Academics, Timetables & Calendar** | `/academics/*`, `/timetables`, `SubstitutionCard.tsx` | Yes | **P2-3** empty `onChange` handler (`SubstitutionCard.tsx:578`) | Yes | **Pass** |
| **6. Attendance & Staff Geofencing** | `/attendance`, `StaffPunchCard.tsx`, `staffGeofenceService.ts` | Yes | Clean (server-side Haversine `6,371,000 m`; live distance tester) | Yes | **Pass** |
| **7. HR, Staff & Payroll** | `/hr/*`, `hrService.ts`, `hrDepartmentPresets.ts` | Yes | **P1-7** `localhost:3002` fallback (`hrDepartmentPresets.ts:146`) | Yes | **Conditional** |
| **8. Finance, Fees & Accounting** | `/school/accounts/*`, `BankReconciliationClient.tsx`, `razorpayGateway.ts` | Yes | **P1-1** unconditional `Load Sample Statement` button posting fake rows (`demo-1`/`demo-2`/`demo-3`) | Yes | **Conditional (P1)** |
| **9. Exams & Report Cards** | `/exams/*`, `/principal/*` | Yes | Clean (0 mock arrays or stubs found) | Yes | **Pass** |
| **10. Library** | `/library/*`, `libraryService.ts` | Yes | Clean (`Settle Fine` wired to accounting voucher) | Yes | **Pass** |
| **11. Transport & Driver PWA** | `/transport/*`, `/driver/*`, `DriverDashboardClient.tsx`, `transportService.ts` | Yes | Pune GPS fallback already removed in `2f0fe698`; **P1-7** `localhost:3002` fallback (`transportService.ts:1155`) | Yes | **Conditional** |
| **12. Role PWAs & DPDP/APAAR Consent** | `ConsentPortalClient.tsx`, `parentPortalService.ts`, `parentDigitalConsentService.ts`, `page.tsx` | Yes | **P0-1** live `'123456'` OTP copy; **P0-2** in-memory OTP stores; **P2-2** `"Demo Account Login"` CTA | Yes | **Blocked (P0)** |

---

## 3. Detailed Findings Register

### P0 Blocker

| ID | File:Line | Exact Finding | Runtime Impact | Concrete Fix |
| --- | --- | --- | --- | --- |
| **P0-1** | `frontend/src/app/(parent)/portal/consent/ConsentPortalClient.tsx:92` | `setOtpStatusMsg("OTP generated and sent to console! (Accepts '123456' or code)")` | Shown unconditionally to parents in production during DPDP consent changes; advertises a fake/console `'123456'` OTP bypass | Replace with `"Verification code sent to your registered mobile/email."` |
| **P0-2** | `backend/src/lib/auth/mobilePasswordResetService.ts:48-65`<br>`backend/src/lib/parent/parentPortalService.ts:879-888,958-971`<br>`backend/src/lib/students/parentDigitalConsentService.ts:60-81` | `globalThis` `Map` stores (`__pwResetOtpMap`, `__pwResetTokenMap`, `__pwResetRateMap`, `__dpdpOtpStore`, `__parentApaarOtpStore`, `__parentApaarRateStore`) | Non-durable; OTP verification, reset tokens, and rate limits break across horizontal pods and wipe on restart | Move hashed OTPs, reset tokens, and rate-limit counters to Valkey/Redis with TTL and atomic consume/increment (or a Postgres expiry table) |
| **P0-3** | `backend/src/lib/rateLimiter.ts:78-125`<br>`backend/src/lib/redisConnection.ts:122-130`<br>`backend/src/server/http.ts:235` | `memoryRateLimitMap` clears all entries at `> 10,000` keys; `getRedisClient()` warns and falls back to `127.0.0.1:6379`; `@fastify/rate-limit` uses `skipOnError: true` | Multi-instance rate limiting degrades to per-pod memory or bypasses entirely during Redis outage | Throw in `NODE_ENV=production` when `REDIS_URL`/`VALKEY_URL` is missing inside `getRedisClient()`; use bounded LRU or fail-closed on auth/OTP routes |

### P1 High

| ID | File:Line | Exact Finding | Runtime Impact | Concrete Fix |
| --- | --- | --- | --- | --- |
| **P1-1** | `frontend/src/app/(admin)/school/accounts/bank-reconciliation/BankReconciliationClient.tsx:241-278,497-504` | Unconditional `Load Sample Statement` button sends fabricated `demo-1`/`demo-2`/`demo-3` rows to `matchBankStatementAction` | Any accountant in production can inject fabricated bank statement rows into BRS | Remove button or gate strictly behind `schoolName?.includes("DEMO")` / `NODE_ENV !== "production"` |
| **P1-2** | `frontend/src/lib/authSessionEdge.ts:125` | `pathname.startsWith("/api/demo")` in public middleware allowlist | Stale unauthenticated bypass if any `/api/demo` route is ever mounted or proxied | Delete `pathname.startsWith("/api/demo")` |
| **P1-3** | `frontend/src/lib/apiClient.ts:51` | `getBackendInternalUrl()` silently falls back to `"http://127.0.0.1:4000"` | Misconfigured prod SSR silently targets loopback instead of failing fast | Restrict localhost fallback to `NODE_ENV !== "production"`; throw in prod |
| **P1-4** | `backend/src/lib/sms.ts:116-124`<br>`backend/src/lib/email.ts:57-64` | Demo short-circuits active unconditionally in production (`+91981100*`/`+91980000*` and `@demo.schoolos.io`, `@schoolmitra.internal`, `includes("demo-")`) | Real user emails containing `demo-` (e.g. `demo-office@school.edu.in`) silently report `delivered: true` without sending | Gate both strictly behind `process.env.NODE_ENV !== "production"` |
| **P1-5** | `backend/src/lib/storage.ts:229-232,487-588` | `getPresignedUploadUrl()`, `uploadMultipartPart()`, `finishMultipartUpload()`, `abortMultipartUploadSafe()`, `deleteStorageObject()`, and `storageObjectExists()` fall back to local filesystem (`os.tmpdir()`) when `!hasS3Credentials()` without checking `NODE_ENV` | Silent ephemeral local disk writes in production if S3 env vars fail to bind | Apply the same `NODE_ENV === "production" && process.env.ALLOW_LOCAL_STORAGE_FALLBACK !== "true"` throw used by `uploadBufferToS3` |
| **P1-6** | `backend/src/lib/impersonation.ts:12-22` | `if (NODE_ENV === "production" && !process.env.CI && ...)` skips secret throw when `CI` is set | A prod container with `CI=true` could sign impersonation tokens with the hardcoded fallback string | Remove `!process.env.CI` from the production secret check |
| **P1-7** | `backend/src/lib/admissions/admissionsService.ts:1359`<br>`backend/src/lib/notifications/roleOnboardingDispatch.ts:43`<br>`backend/src/lib/settings/rolesStewardshipService.ts:772`<br>`backend/src/lib/transport/transportService.ts:1155`<br>`backend/src/server/http.ts:211`<br>`packages/validators/src/hrDepartmentPresets.ts:146` | Outbound link / CORS origin fallback to `"http://localhost:3002"` when `NEXT_PUBLIC_APP_URL` is unset | Emails/SMS/invites contain broken `localhost:3002` links if `NEXT_PUBLIC_APP_URL` is missing | Enforce `NEXT_PUBLIC_APP_URL` in `backend/src/env.ts` when `NODE_ENV === "production"` |

### P2 Cleanup

| ID | File:Line | Exact Finding | Runtime Impact | Concrete Fix |
| --- | --- | --- | --- | --- |
| **P2-1** | `frontend/src/app/(auth)/login/login-form.tsx:20-27,41-190,445` | Unused `DEMO_BOARDS` / `DEMO_ROLE_CARDS` arrays + mojibake (`Signing inâ€¦`) | Dead code + garbled spinner ellipsis | Remove dead arrays/unused icon imports and fix UTF-8 ellipsis |
| **P2-2** | `frontend/src/app/page.tsx:164` | Landing page CTA says `"Demo Account Login"` | Confuses production visitors | Rename to `"Sign In"` |
| **P2-3** | `frontend/src/components/teacher/SubstitutionCard.tsx:578` | Empty `onChange={() => {}}` on controlled checkbox | Minor a11y/keyboard friction | Wire `onChange={() => togglePeriodSelection(p.id)}` |
| **P2-4** | `reset-db.mjs` (repo root) | Stray database reset script at repository root | Risk of accidental execution; clutter | Move under `scripts/` or delete if obsolete |

---

## 4. Verified Clean / Intentional Static Data
- **HTML input placeholders & CSV sample values:** `SetupBuilderClient.tsx`, `fee-groups/page.tsx`, `ImportCenterClient.tsx`, `SchoolProvisionModal.tsx`, `Step2Profile.tsx`, `Step6Admin.tsx`, `lib/importExportEngine.ts` (never substituted into live DB queries).
- **Real polling loops (not fake saves):** `ExportDialog.tsx:107` and `ImportWizard.tsx:204` (`setTimeout(r, 1000)` polling `/api/import-export/jobs/{id}`).
- **Post-save reload:** `BankReconciliationClient.tsx:368` (runs only after `res.success`).
- **Demo-tenant runtime badges:** `AdminShell.tsx:33`, `PwaHeader.tsx:94`, `Sidebar.tsx:266`, `TeacherIdentityHeader.tsx:82` (correctly gated by `schoolName?.includes("DEMO")`).
- **Exam blueprint initializer:** `seedExamBoardDefaults` (`backend/src/lib/examSeeding.ts`) — legitimate idempotent tenant setup, not demo data.
- **Benign schema comment:** `database/src/schema/transport.ts:148` (`// GPS pings from tracker device (webhook stub)`).

---

## 5. External Adapter Production Checklist (Required `.env`)

- **Core / Security (mandatory):** `NODE_ENV=production`, `DATABASE_URL`, `AUTH_SECRET` (64+ bytes recommended), `ENCRYPTION_KEY` (64 hex chars, non-demo), `CRON_SECRET`, `GPS_DEVICE_API_KEY`, `NEXT_PUBLIC_APP_URL`.
- **Redis / Valkey & BullMQ:** `VALKEY_URL` (or `REDIS_URL`, or `VALKEY_HOST` + `VALKEY_PORT` + `VALKEY_PASSWORD`).
- **S3 Object Storage:** `S3_BUCKET` (or `S3_BUCKET_DOCUMENTS` / `AWS_S3_BUCKET_NAME`), `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` (`ap-south-1`), optional non-localhost `AWS_S3_ENDPOINT`.
- **SMS (`SMS_PROVIDER`):** Twilio (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER`) or MSG91/Fast2SMS/DLT (`SMS_API_KEY`, `SMS_SENDER_ID`, `SMS_DLT_PE_ID`, `SMS_DLT_TEMPLATE_ID`).
- **Email (SMTP):** `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_PORT`, `SMTP_SECURE`, `EMAIL_FROM`.
- **WhatsApp:** `WHATSAPP_API_URL`, `WHATSAPP_API_KEY`, `WHATSAPP_WEBHOOK_SECRET`, `WHATSAPP_WEBHOOK_VERIFY_TOKEN`, `WHATSAPP_ONBOARDING_TEMPLATE`.
- **Razorpay:** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.
- **Web Push (VAPID):** `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.
