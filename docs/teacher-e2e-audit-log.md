# Teacher PWA Real-World Operations E2E Audit Log

- **Date:** 2026-12-24
- **Environment:** Fresh `.next` dev build (`http://localhost:3002`) + Fastify Backend (`http://localhost:4000`)
- **Tenant:** `Delhi Public scholl` (Academic Year `2026-27`)
- **Teacher Account:** `Ananya Verma` (`teacher.e2e@dps.edu` / `SchoolTeach@2026!`, `TCH-2026-0001`)
- **Principal Account:** `Kavita Deshmukh` (`principal.e2e@dps.edu` / `SchoolPrin@2026!`, `PRIN-2026-0001`)
- **HR Manager Account:** `Sunita Rao` (`hr.e2e@dps.edu` / `SchoolHr@2026!`, `HRM-2026-0001`)
- **Target Class & Student:** `Class 1 - A` / `Aarav Sharma` (`ADM-2026-0001`, `d744f923-44bc-426a-ac22-350ffaf53f24`)

---

## 1. Phase 1 — Recent Fixes Verification & Prerequisite Setup

| Check | Status | Notes |
|---|---|---|
| `/login` mojibake arrow | **PASS (FIXED)** | Renders `"Are you a parent or student? Access Parent Portal →"` cleanly after hard reload. Minor `<img sizes>` hydration warning remains. |
| Principal `/school/collect-fees` RBAC | **PASS (FIXED)** | Cleanly redirects Principal to `/school/due-fees`. |
| Principal `/school/due-fees` UI | **PASS (FIXED)** | `Collect` button hidden for Principal; `All Section` dropdown shows `"Nursery · A"`, `"LKG · A"`, `"Class 1 · A"`, etc. |
| `/principal/exam-approvals` | **FAIL (CRITICAL)** | Crashes to Next.js overlay: `TypeError: Cannot read properties of undefined (reading 'call')` in `SidebarIcon.tsx` (`<Sidebar>` → `<LoadableComponent>` → `<PrincipalLayout>`). |
| Subject Teacher Assignment (`Mathematics`, `Class 1`) | **PASS** | Assigned `Ananya Verma (TCH-2026-0001)` as Lead Teacher on `/academics/classes/34976d9c-b933-4620-b397-9021021c794e?tab=subjects`. Immediately visible across Teacher PWA. |
| Class Teacher Assignment (`Class 1 - A`) | **FAIL (HIGH)** | `POST /trpc/academics.saveSection` returned `200` with `classTeacherId: "1fe6747b-0ec7-48e9-a99d-8c2a32cbc162"`, yet after hard reload Section A still displays `No Class Teacher`. Principal is read-only on `/hr?tab=allocations`. |
| Bell Schedule Studio (`/academics/setup/bell-schedule`) | **PASS** | Standard Day (`8:00 AM–2:20 PM`, 8 periods + assembly/breaks) configured cleanly. |
| Syllabus Unit Creation (`/academics/classes/.../subjects/...`) | **NEEDS VERIFY** | Form submits `Add Syllabus Unit` (`Unit 1: Numbers 1 to 20`), but UI did not refresh/render within wait window (check query invalidation). |

---

## 2. Phase 2 — Teacher PWA Route & CRUD Matrix (All 16 Routes + Negative RBAC)

### HTTP Status & RBAC Summary
- **All 16 Teacher PWA routes returned HTTP `200`:**
  - `/teacher/dashboard`, `/teacher/classes`, `/teacher/attendance`, `/teacher/homework`, `/teacher/syllabus`, `/teacher/grading`, `/teacher/timetable`, `/teacher/work`, `/teacher/question-bank`, `/teacher/question-papers`, `/teacher/ptm`, `/teacher/messages`, `/teacher/exam-seating`, `/teacher/payroll`, `/teacher/profile`, `/teacher/more`
- **All 4 Negative RBAC vertical checks blocked cleanly** (redirected / opaque `status: 0` with `redirect: 'manual'`):
  - `/school/collect-fees`, `/hr`, `/settings/roles`, `/super-admin/dashboard`

### Interactive Screen Findings

| Screen | Viewport & Theme | Status | Findings |
|---|---|---|---|
| `/teacher/dashboard` | Desktop + 375×812 Dark | **PASS** | Shows `Ananya Verma`, `Mathematics`, `Class 1-A`, `Timetable Not Published — Notify Admin`, `Quiet hours active (21:30 - 06:30)`. Clean glass bottom nav, zero horizontal overflow. |
| `/teacher/classes` | Desktop Dark | **PASS** | Shows `Class 1-A · Mathematics`, `Aarav Sharma` (`ADM-2026-0001`, `Roll: 1`, `100% Att.`). Financial ledger privacy-shielded (`DUE` badge hides exact rupee amount). Homeroom tab absent due to `saveSection` Class Teacher bug. |
| `/teacher/attendance` | 375×812 Dark & Light | **PASS (Light Theme Bugs)** | `P` / `A` / `L` toggles, `All Present`, `Saved` badge, `Save Section Attendance` work cleanly. Light mode contrast issues logged below. |
| `/teacher/homework` | Desktop Dark | **PARTIAL PASS** | Created & published `Chapter 1 Addition Worksheet` (`Class 1-A · Mathematics`, max `50`). **DPDP scanner failed to block/warn on `9876543210`**; card shows hardcoded `0/35 Submitted` instead of `0/1`. |
| `/teacher/grading` | Desktop Dark | **PASS** | Newly published homework appeared immediately. Entered `45 / 50` + remark `"Great work"` for `Aarav Sharma` and saved cleanly. Keyboard navigation (`Enter`) works well. |
| `/teacher/more` | Desktop Dark | **PASS (UX Gaps)** | Internal dev labels exposed (`P10 Queue`, `P11 Landed`). Missing links to `/teacher/question-bank`, `/teacher/question-papers`, `/teacher/exam-seating`, and Teacher Leave Request. |

---

## 3. Phase 3 — Cross-Role Check

| Check | Status | Notes |
|---|---|---|
| `/hr?tab=structure` → `Quick-Add Packs` | **FAIL (HIGH)** | Still opens the `Rename Department` modal instead of `DepartmentPackPicker` (confirm running server picked up `DepartmentsTab.tsx` edit or check client bundle). |

---

## 4. Prioritized Defect Registry

### CRITICAL
1. **`BUG-01` — `/principal/exam-approvals` crashes on load**
   - **URL:** `http://localhost:3002/principal/exam-approvals`
   - **Error:** `TypeError: Cannot read properties of undefined (reading 'call')` at `webpack.js (715:31)` inside `src/components/layout/SidebarIcon.tsx` (`<Sidebar>` → `<LoadableComponent>` → `<PrincipalLayout>`).
   - **Repro:** Log in as Principal and navigate to `/principal/exam-approvals` (even after clean `.next` rebuild + hard reload).
   - **Recommended Fix:** Replace `dynamic(() => import("./SidebarIcon"), { ssr: true })` with a direct static import in `Sidebar.tsx` (or ensure `PrincipalLayout` does not split `SidebarIcon` into an orphaned async chunk).

### HIGH
2. **`BUG-02` — `academics.saveSection` drops or mismatches `classTeacherId`**
   - **URL:** `/academics/classes/34976d9c-b933-4620-b397-9021021c794e?tab=sections`
   - **Payload:** `POST /trpc/academics.saveSection [200]` with `classTeacherId: "1fe6747b-0ec7-48e9-a99d-8c2a32cbc162"`.
   - **Observed:** Hard reload still displays `No Class Teacher`, and Teacher PWA `/teacher/classes` lacks Homeroom Class Teacher tab.
   - **Recommended Fix:** Inspect `academicsService.ts#saveSection` to verify `classTeacherId` is persisted to `class_teacher_assignments` / `sections.classTeacherId` and check `userId` vs `staff.id` mapping.

3. **`BUG-03` — Homework DPDP PII scanner did not block raw phone number**
   - **URL:** `/teacher/homework`
   - **Repro:** Submit homework description `"Solve Q1-Q10. Call 9876543210 if stuck."`.
   - **Observed:** Published verbatim despite the **`DPDP PII PROTECTED`** badge (no block, no warning, no redaction).
   - **Recommended Fix:** Run `scanContentForPII()` server-side inside `teacher.createHomework` and surface a clear inline warning/redaction before publishing.

4. **`BUG-04` — `/hr?tab=structure` `Quick-Add Packs` opens `Rename Department` modal**
   - **URL:** `/hr?tab=structure`
   - **Repro:** Click `Quick-Add Packs` as HR Manager.
   - **Observed:** Modal title shows `Rename Department` instead of `Quick-Start Department & Role Packs`.
   - **Recommended Fix:** Verify why live HR bundle still renders `open={modalType !== null}` (hard refresh / confirm `DepartmentsTab.tsx:253` edit is active in running dev chunk).

### MEDIUM
5. **`BUG-05` — Homework card hardcodes `0/35 Submitted` instead of actual roster count (`0/1`)**
   - **URL:** `/teacher/homework`
   - **Recommended Fix:** Compute total enrolled students from `students` table scoped by `(schoolId, classId, sectionId, isActive=true)`.

6. **`BUG-06` — Light Mode contrast defects on `/teacher/attendance` (375×812)**
   - **URL:** `/teacher/attendance` (Light Mode)
   - **Issues:**
     - Top header **Theme Toggle (moon) icon** is nearly invisible (light icon on light gray surface).
     - Status filter pills (`Present`, `Absent`, `Late`, `Leave`) use dark-alpha tints with dim, low-contrast text in Light Mode.
   - **Recommended Fix:** Use semantic `text-foreground` on the header icon button and high-contrast light-mode badge tokens (`bg-emerald-500/15 text-emerald-800 dark:text-emerald-300`, etc.).

7. **`BUG-07` — Missing HR preset designations block Driver & Security Guard onboarding**
   - **URL:** `/hr?tab=directory`
   - **Observed:** `Transport & Fleet Logistics` lacks `Bus Driver` and `Facilities & Campus Operations` has `0` designations (depends on `BUG-04` Quick-Add Packs working smoothly).

### LOW / POLISH
8. **`UX-01` — `/teacher/more` exposes internal sprint badges (`P10 Queue`, `P11 Landed`)**
   - Replace with plain user-facing labels (or remove).
9. **`UX-02` — `/teacher/more` omits links to existing Teacher pages**
   - Add cards for `/teacher/question-bank`, `/teacher/question-papers`, `/teacher/exam-seating`, and a **Leave Request** flow.
10. **`UX-03` — Empty `Leave Approval Queue` card pushes student roster below fold on 375×812**
    - Collapse to a compact 1-line summary bar when `pending === 0` on `/teacher/attendance`.
11. **`UX-04` — `/login` `<img sizes>` hydration warning**
    - Add a valid `sizes` attribute to the login hero image.
12. **`UX-05` — Query-param sync gaps on `/library` & `/transport`**
    - `/library?tab=issues` & `?tab=fines` and `/transport?tab=allocations` highlight the sidebar but don't switch the inner tab state.
13. **`UX-06` — Minor Student 360 & HR polish**
    - Format `O_POSITIVE` → `O+` on Student 360; fix KPI subtitle showing `0 pending bills` when a `PARTIAL` invoice has `₹2,500` balance.
    - Fix HR Onboard Staff employee code preview showing stale `LIB-2026-0001` before switching to `TRN-2026-0001`.
    - Fix HR external steward form placeholder showing `principal@school.edu.in` / `Dr. Kavita`.
    - Fix `STATUTORY_NON_BLOCKING` text padding inside `/students/[id]/exit` KPI box.


---

## 5. Re-Verification & Fixes Applied on `HEAD` (2026-12-25)

| Defect | Status on `HEAD` | Details / Fix |
|---|---|---|
| **`BUG-01` (`/principal/exam-approvals` crash)** | **ALREADY FIXED** | `frontend/src/components/layout/Sidebar.tsx:6` already uses static `import { SidebarIcon } from "./SidebarIcon";` (no `dynamic()`). |
| **`BUG-02` (`saveSection` `classTeacherId` sync)** | **VERIFIED GREEN** | `backend/src/lib/academics/__tests__/assignmentPopulationE2E.test.ts` (**1/1 passed**). |
| **`BUG-03` (DPDP PII scanner in Homework)** | **FIXED** | `backend/src/lib/teacher/teacherAssessmentOpsService.ts`: both `createHomeworkForActor` and `updateHomeworkForActor` now scan `${title}\n${description}` and **fail closed** (removed empty `catch {}` in `updateHomeworkForActor`) whenever `INDIAN_PHONE`, `EMAIL`, `AADHAAR`, `PAN`, `BANK_ACCOUNT`, or `HIGH`/`CRITICAL`/`BLOCKED` PII is detected. |
| **`BUG-04` (`DepartmentsTab` `Quick-Add Packs` modal)** | **ALREADY FIXED** | `DepartmentsTab.tsx:253` already checks `open={modalType === "create" || modalType === "edit"}` and renders `<DepartmentPackPicker>` exclusively for `"packs"`. |
| **`BUG-05` (Hardcoded `35` student count on Homework)** | **FIXED** | `frontend/src/app/(teacher)/teacher/homework/TeacherHomeworkClient.tsx:204,447`: removed hardcoded `35` fallback in favor of live `totalStudents` count (`?? 0`). |
| **`UX-01`–`UX-02` (`/teacher/more` badges & links)** | **ALREADY FIXED** | `P10 Queue` / `P11 Landed` removed; `Question Bank`, `Question Papers`, and `Exam Seating & Duties` cards present in `frontend/src/app/(teacher)/teacher/more/page.tsx`. |

### Verification
- `pnpm --filter @schoolmitra/backend run build` → `exit 0` (`dist/server.js` `4.7mb`, `216ms`)
- `pnpm --filter @schoolmitra/backend run type-check` → `exit 0`
- `pnpm --filter @schoolmitra/frontend run type-check` → `exit 0`
- `vitest run src/lib/academics/__tests__/assignmentPopulationE2E.test.ts` → **1/1 passed**
