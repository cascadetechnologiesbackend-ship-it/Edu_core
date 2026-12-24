# Accountant Role End-to-End Audit Log (Modules, CRUD, Financial Maths & UI/UX)

- **Date:** 2026-12-25
- **Environment:** Next.js dev (`http://localhost:3002`) + Fastify Backend (`http://localhost:4000` & isolated rebuilt `:4011` / `:4012`)
- **Tenant:** `Delhi Public scholl` (`ed4617c7-4249-4b1d-be9a-562e069cccca`, Academic Year `2026-27`)
- **Accountant Account:** `accountant.e2e@dps.edu` (`SchoolAcct@2026!`, role `ACCOUNTANT`)
- **Principal Account:** `principal.e2e@dps.edu` (`SchoolPrin@2026!`, role `PRINCIPAL`)
- **Target Student & Invoice:** `Aarav Sharma` (`ADM-2026-0001`, `Class 1 - A`, Invoice `#INV-2026-A1BB38DE`, Receipt `#REC-2026-4E75D7`, Voucher `REC-2026-27-0001`)
- **Test Records Created (Kept for UI Inspection):**
  - Vendor: `Apex Stationery & Lab Supplies (E2E)` (`VND-E2E-001`, ID `584958c9-85bd-40f6-9425-8449feabd7b4`)
  - Cost Centre: `Primary Wing Operations (E2E)` (`CC-PRIM-E2E`)

---

## 1. Static Hard-Blocker Fixes Applied & Verified Live

| # | Finding | Original State | Fix Applied | Live Verification |
|---|---|---|---|---|
| **1** | **Financial Statements RBAC (`403` for `ACCOUNTANT`)** | `accounting.ts:230-248` used `principalProcedure` and `accountingPagesService.ts:1108,1125,1141` restricted to `["SUPER_ADMIN","SCHOOL_ADMIN","PRINCIPAL"]`. | Switched `getTrialBalance`, `getIncomeExpenditure`, and `getBalanceSheet` to `accountantProcedure` and added `"ACCOUNTANT"` to `requireAuth()`. | **PASS** — All 3 return **`HTTP 200 ok=true`** for `ACCOUNTANT`. |
| **2** | **Fiscal Lock Router Guard Drift** | `fees.ts:406` used bare `protectedProcedure` (relying solely on service-level `SUPER_ADMIN` check at `feesOperationsService.ts:477`). | Upgraded `toggleAcademicYearFiscalLock` to **`superAdminProcedure`** so RBAC fails closed at both router and service layers. | **PASS** — Both `ACCOUNTANT` and `PRINCIPAL` receive **`HTTP 403`**. |
| **3** | **Sidebar Capability Tag Drift** | `packages/validators/src/roleConfig.ts:130` tagged `BRS Reconcile` as `access: "read-only"` despite Accountant holding BRS write mutations. | Removed `access: "read-only"` from `BRS Reconcile` (kept on `Concession Summary`), rebuilt `@schoolmitra/validators`. | **PASS** — Browser confirmed no erroneous `read-only` badge on `BRS Reconcile`. |

---

## 2. Live Browser UI/UX, Route & Console Matrix (All 18 Routes + 3 Negative RBAC)

| # | Route | Status | Console / Network Errors | Desktop Overflow | Key Findings / Notes |
|---|---|---|---|---|---|
| 1 | `/school/fees-dashboard` | **PASS** | 0 errors (1 a11y) | No (`1920/1920`) | Default landing page. INR clean (`₹0.00`, `₹2,500.00`, `₹5,000.00`). Seed typo: `Delhi Public scholl`. |
| 2 | `/school/collect-fees` | **PASS** | 0 errors (2 a11y) | No (`1920/1920`) | `Aarav Sharma` fee card accurate: Billed `₹5,000`, Paid `₹2,500`, Outstanding `₹2,500`, Overdue `₹2,500`. Header button `Open BRS preview B` wraps to row 2. |
| 3 | `/school/due-fees` | **PASS** | 0 errors (12 a11y) | No (`1920/1920`) | Shows 1 matching invoice (`₹2,500`, `PARTIAL`). |
| 4 | `/school/transactions` | **PASS** | 0 errors (2 a11y) | No (`1920/1920`) | Shows `REC-2026-4E75D7` (`₹2,500.00`, `CASH`) with reprint & PDF link. |
| 5 | `/school/fees-discount` | **PASS** | 0 errors (6 a11y) | No (`1920/1920`) | Policy creation form + templates list render cleanly. |
| 6 | `/school/refunds` | **PASS** | 0 errors (1 a11y) | No (`1920/1920`) | Minor INR formatting inconsistency: `₹ 0.00` (with space) vs `₹0.00` elsewhere. |
| 7 | `/school/fee-structures` | **PASS** | 0 errors (**100 a11y**) | No (`1920/1920`) | 6 fee heads × 15 classes matrix loads cleanly; 100 numeric inputs lack `id`/`name`. |
| 8 | `/accountant/dashboard` | **PARTIAL** | 0 errors | N/A | **UX Bug:** Silently redirects to `/school/fees-dashboard` even though top tab `Accountant Desk` links to `/accountant/dashboard`. (`/school/accounting/dashboard` loads directly with 0 errors and 0 a11y issues.) |
| 9 | `/accountant/vouchers` | **PASS** | 0 errors (3 a11y) | No (`1920/1920`) | Tally hotkeys (`F4–F9`) clean; shows `REC-2026-27-0001` (`POSTED`, `₹2,500.00`). |
| 10 | `/accountant/day-book` | **PASS** | 0 errors (3 a11y) | No (`1920/1920`) | Balanced register: `Dr ₹2,500.00 \| Cr ₹2,500.00`. |
| 11 | `/accountant/ledgers` | **PASS** | 0 errors (1 a11y) | No (`1920/1920`) | 40 Tally-grouped accounts load cleanly with INR formatting. |
| 12 | `/accountant/bank-reconciliation` | **PASS** | 0 errors (1 a11y) | No (`1920/1920`) | Clean empty state (no bank accounts configured yet). |
| 13 | `/accountant/reports` | **PASS** | 0 errors (2 a11y) | No (`1920/1920`) | **Zero `403` errors.** Trial Balance (`Balanced`, `Dr ₹2,500 \| Cr ₹2,500`), I&E (`Surplus ₹0`), Balance Sheet (`Tied Out`, `Assets ₹0 \| L+E ₹0`) load cleanly. *UX gap:* Statement cards expose CSV/XLSX downloads only—no `Open Statement` drill-down button. |
| 14 | `/accountant/vendors` | **PASS** | 0 errors (1 a11y) | No (`1920/1920`) | Displays `Apex Stationery & Lab Supplies (E2E)`. One icon button lacks `aria-label`. |
| 15 | `/accountant/cost-centres` | **PASS** | 0 errors (**0 a11y**) | No (`1920/1920`) | Displays `Primary Wing Operations (E2E)` (`CC-PRIM-E2E`). Cleanest screen. |
| 16 | `/accountant/budgets` | **PASS** | 0 errors (1 a11y) | No (`1920/1920`) | Clean empty state. |
| 17 | `/accountant/cheques` | **PASS** | 0 errors (3 a11y) | No (`1920/1920`) | Clean register with status/direction filters. |
| 18 | `/accountant/petty-cash` | **PASS** | 0 errors (14 a11y) | No (`1920/1920`) | Imprest float `₹5,000.00` + expense form render cleanly; 7 fields lack `id`/`name` & `<label>`. |

*(Zero React hydration warnings and zero HTTP 4xx/5xx API errors across all 18 routes.)*

---

## 3. Financial & Double-Entry Mathematical Invariants

| # | Invariant / Formula | Expected | Observed | Delta | Verdict |
|---|---|---|---|---|---|
| 1 | **Posted Voucher Double-Entry (`REC-2026-27-0001`)** | `SUM(debit) === SUM(credit)` | `DR 2500.00`, `CR 2500.00` | `0.00` | **PASS** |
| 2 | **Invoice Balance (`INV-2026-A1BB38DE`)** | `gross - discount + late_fee + tax === net` | `5000.00 - 0.00 + 0.00 + 0.00 = 5000.00` | `0.00` | **PASS** |
| 3 | **Partial Payment Allocation** | `net - paid === balance` (`PARTIAL`) | `5000.00 - 2500.00 = 2500.00` (`PARTIAL`) | `0.00` | **PASS** |
| 4 | **Receipt Payment Parity** | `payment.amount_paid === invoice.paid_amount` | `REC-2026-4E75D7`: `2500.00 === 2500.00` | `0.00` | **PASS** |
| 5 | **Receipt PDF Generation (`GET /api/receipt/:id`)** | `HTTP 200`, `application/pdf` > 1 KB | `HTTP 200`, `application/pdf`, `6,963 bytes` | — | **PASS** |
| 6 | **Trial Balance Identity** | `SUM(DR) === SUM(CR)` | `Balanced`, `Dr ₹2,500 \| Cr ₹2,500` | `0.00` | **PASS** |
| 7 | **Income & Expenditure Identity** | `Surplus === Income - Expenditure` | `Inc=0`, `Exp=0`, `Surplus=0` | `0.00` | **PASS** *(see Note below)* |
| 8 | **Balance Sheet Identity** | `Assets === Liabilities + Equity` | `Tied Out` (`Assets ₹0 \| L+E ₹0` on current report filter) | `0.00` | **PASS** |
| 9 | **Negative Fee Payment Rejection** | `400` / rejected | `HTTP 400` on `amount: -5000` | — | **PASS** |
| 10 | **Unbalanced Manual JV Rejection** | `400` / rejected | `HTTP 400` on `1000 DR` vs `999.99 CR` payload | — | **PASS** |

> **Accounting Model Observation (`MEDIUM`):** On the existing `₹2,500` cash receipt (`REC-2026-27-0001`), the ledger posted `DR Cash-in-Hand (1000)` / `CR Student Receivable (1200)` (two `ASSET` accounts), while `Income & Expenditure` reports `totalIncome: 0`. If the school uses accrual accounting, invoice issuance should post `DR Student Receivable (1200)` / `CR Fee Revenue Clearing (4000)` so `I&E` and `Balance Sheet` reflect billed revenue and net receivable accurately.

---

## 4. API Read, CRUD & Negative RBAC (Maker-Checker) Matrix

- **All 16 `fees.*` read procedures returned `HTTP 200`:** `getFeesDashboardPage`, `getDueFeesPage`, `getDefaulterListPage`, `getTransactionsPage`, `getFeeTypesPage`, `getFeeStructuresPage`, `getFeesDiscountPage`, `getLateFeePolicyPage`, `getInstallmentPlansPage`, `getConcessionApprovalsPage`, `getFeeRefundsPage`, `getOnlinePaymentsPage`, `getFeeChallansPage`, `getGenerateDueSlipPage`, `getDueSlipHistoryPage`, `getAdminFeeQueries`.
- **All 10 `accounting.*` read procedures returned `HTTP 200`:** `getAccountantDashboard`, `getTrialBalance`, `getIncomeExpenditure`, `getBalanceSheet`, `getConcessionSummaryPage`, `getBankAccountsPage`, `getExpenseHeadsPage`, `getExpensesPage`, `getIncomeHeadsPage`, `getIncomesPage`, `getChartOfAccountsForJV` (`7` seeded accounts), `getQuickVoucherFormOptions`.
  - *(Note: `accounting.load*Page` endpoints expect `{ routePath: string }` input—returning `400` when invoked without `routePath`, which works cleanly when called by Next.js pages.)*
- **Live CRUD Writes Passed (`200 ok=true`):**
  - `accounting.createVendor` (`VND-E2E-001` — `Apex Stationery & Lab Supplies (E2E)`)
  - `accounting.createCostCentre` (`CC-PRIM-E2E` — `Primary Wing Operations (E2E)`)
- **All 19 / 19 Negative RBAC & Maker-Checker Separation-of-Duties Checks Passed (`HTTP 403`):**
  - `ACCOUNTANT` → `fees.toggleAcademicYearFiscalLock` (`403`), `accounting.loadApprovalsPage` (`403`), `accounting.loadYearEndClosingPage` (`403`), `accounting.approveVoucher` (`403`), `accounting.rejectVoucher` (`403`), `accounting.cancelVoucher` (`403`), `accounting.executeYearEndClosing` (`403`), `fees.cancelTransaction` (`403`), `fees.decideConcession` (`403`), `fees.decideInstallmentPlan` (`403`), `fees.approveFeeRefund` (`403`), `fees.rejectFeeRefund` (`403`), `fees.processFeeRefund` (`403`), `fees.reverseOnlinePayment` (`403`), `fees.processFeesCarryForward` (`403`), `fees.getFeeAuditPage` (`403`), `fees.getFeesCarryForwardPage` (`403`).
  - `PRINCIPAL` → `fees.toggleAcademicYearFiscalLock` (`403`), `fees.processCounterCollection` (`403`).
- **Browser Negative RBAC Navigation:**
  - `/hr` → cleanly redirected to `/school/fees-dashboard`.
  - `/accountant/vouchers/approvals` & `/accountant/year-end-closing` → blocked (redirected to `/login` with session cookie preserved; UX polish: redirect to `/school/fees-dashboard` or `403` page instead of `/login`).

---

## 5. Dark/Light Theme, Mobile (`390×844`) & Accessibility Findings

### Theme Contrast
- **No white-on-white or dark-on-dark contrast blockers** in either Light or Dark mode across `/school/fees-dashboard`, `/school/collect-fees`, `/school/accounting/dashboard`, `/accountant/vouchers`, and `/accountant/reports`.
- **Minor theme bug (`LOW`):** On initial Dark mode load of `/school/fees-dashboard`, the theme toggle button's `aria-label` reads `"Switch to dark mode"` (clicking it switches to Light mode).
- **Minor contrast polish (`LOW`):** Active `Cash` payment button on `/school/collect-fees` in Dark mode uses bright green with white text (readable, slightly lower contrast than Light mode).

### Mobile (`390×844`)
- **Horizontal overflow:** None (`390 / 390`) on both `/school/fees-dashboard` and `/school/collect-fees`.
- **Mobile Bug #1 (`MEDIUM`):** Top navbar breadcrumb (`"Delhi Public scholl Admin"`) **overlaps the search magnifying glass icon** on both routes.
- **Mobile Bug #2 (`MEDIUM`):** Floating `"Install App"` PWA prompt pill overlaps the bottom navigation bar icons (`Calendar` / `Fees`).

## 6. Post-Audit Hard-Blocker Fixes Applied (Accrual Ledger + UX + Suite)

### A. Half-Accrual Accounting Bug Fixed (`HIGH` → **RESOLVED**)
- **Root Cause:** `erpAccountingPostingService.ts` defaulted `feeAccountingMode` to `"RECEIPT_BASIS"` while `feeCollectionService.ts` always credited `1200 Student Receivable`, and `feesCatalogService.ts` (`assignFeeStructure`) inserted `feeInvoices` without calling `postFeeInvoiceAccrualVoucher()`. That caused `Cash +₹2,500` / `Receivable -₹2,500` (`Total Assets = ₹0`, `Total Income = ₹0`).
- **Fixes Applied:**
  1. Switched default `feeAccountingMode` to **`"ACCRUAL_ON_INVOICE"`** in `backend/src/lib/erpAccountingPostingService.ts` (explicit `"RECEIPT_BASIS"` opt-in remains honored).
  2. Wired atomic `postFeeInvoiceAccrualVoucher()` inside `withTenant()` in `backend/src/lib/fees/feesCatalogService.ts` (`isRefundable: feeHead.category === "REFUNDABLE"`).
  3. Backfilled accrual voucher `SAL-2026-27-0001` (`deafad02-667d-421b-a702-58495db31c90`) for `INV-2026-A1BB38DE` (`₹5,000.00`).
- **Post-Fix Live Ledger Proof (PostgreSQL):**
  | Account | Type | Debit | Credit | Net Balance |
  |---|---|---|---|---|
  | `1000 Cash-in-Hand (Main Vault)` | `ASSET` | `₹2,500.00` | `₹0.00` | **`₹2,500.00 DR`** |
  | `1200 Student Receivable` | `ASSET` | `₹5,000.00` | `₹2,500.00` | **`₹2,500.00 DR`** |
  | `4000 Fee Revenue Clearing` | `REVENUE` | `₹0.00` | `₹5,000.00` | **`₹5,000.00 CR`** |
  - **Trial Balance:** `DR ₹7,500.00 === CR ₹7,500.00` (delta **`0.00`**)
  - **Income & Expenditure:** `Total Income = ₹5,000.00`, `Surplus = ₹5,000.00` (delta **`0.00`**)
  - **Balance Sheet:** `Total Assets = ₹5,000.00 === Liabilities + Surplus ₹5,000.00` (delta **`0.00`**)

### B. Navigation & Mobile `390×844` Overlap Fixes
1. **Authenticated RBAC Redirects (`frontend/src/components/accounting/loaders.ts`):** Authenticated `ACCOUNTANT` hitting `/accountant/vouchers/approvals` or `/accountant/year-end-closing` now redirects cleanly to `/school/fees-dashboard` (never `/login`).
2. **`Accountant Desk` Tab (`frontend/src/components/finance/FinanceTabs.tsx`):** Updated href directly to `/school/accounting/dashboard`.
3. **Mobile Breadcrumb Overlap (`frontend/src/components/layout/Header.tsx`):** Added `min-w-0 overflow-hidden` on breadcrumb `<nav>`, `<ol>`, and `<li>` so long school names truncate cleanly before the search icon.
4. **Mobile PWA Pill Overlap (`frontend/src/components/pwa/PwaManager.tsx`):** Changed `bottom-4` → **`bottom-20 md:bottom-4`** so `"Install App"` floats cleanly above the mobile bottom nav bar.

### C. Permanent Backend Financial Invariants Suite
- Added **`backend/src/lib/accounting/__tests__/accountantOperations.test.ts`** (**7/7 passed** alongside `collectFlowAndPropagation.test.ts` **2/2 passed** = **9/9 green**):
  1. Full accrual cycle (`Invoice ₹5,000` → `Partial Cash ₹2,500` → `DR === CR`, `Assets === Surplus`).
  2. Cash-to-Bank Contra voucher neutrality (`I&E` unchanged).
  3. Cheque Bounce reversal + return charge.
  4. Petty Cash overdraft block + imprest equation.
  5. Approved/Posted voucher immutability.
  6. Default `ACCRUAL_ON_INVOICE` mode + explicit `RECEIPT_BASIS` opt-in preservation.
  7. BRS duplicate CSV deduplication & odd-rupee installment split parity (`3333.33 + 3333.33 + 3333.34 = 10000.00`).

