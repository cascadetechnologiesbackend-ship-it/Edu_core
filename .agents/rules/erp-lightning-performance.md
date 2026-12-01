# ERP Lightning Performance & Speed of Light Guardrails

This rule enforces sub-100ms response times and ultra-responsive UI rendering across the SchoolMitra ERP.

## 1. Eliminate Database Query Waterfalls (N+1 Queries)
- **Parallelize Independent Queries**:
  - Execute independent **pool-level** or external I/O operations concurrently with `Promise.all([...])`, and coalesce shared cold misses (single-flight).
  - **Single-Transaction Sequential Invariant**: NEVER pass a single `tx` / `pg.Client` (inside `withTenant` / `db.transaction`) into `Promise.all`. Execute queries sharing one transaction client strictly sequentially (`pg@8` deprecates concurrent `client.query()` on a single connection and RLS setup GUCs run per-transaction).
  - **Query Logger Infrastructure Exclusions**: Keep internal transaction plumbing (`security.set_verified_tenant_context`, `to_regprocedure`) whitelisted in `database/src/queryLogger.ts` (`isInfrastructureQuery()`) so SSR query-budget enforcement does not flag setup overhead.
- **Avoid Queries in Loops**:
  - NEVER execute queries inside `.map()`, `.forEach()`, or `for` loops.
  - Fetch related entities in bulk using `inArray(table.id, ids)` or relational joins (`with: { ... }`).

## 2. Multi-Level Caching for Master & Static Data
- **Request-Level Deduplication**:
  - Wrap tenant and master lookups (e.g. `getActiveTenant()`, `getActiveAcademicYear()`) in React `cache()` so redundant calls in the same render cycle cost 0ms.
- **Cross-Request Redis / In-Memory Caching**:
  - Frequently accessed, slow-changing master records (Fee Heads, Fee Structures, Class Lists, Subjects, Roles, System Settings) must be cached in Redis with appropriate cache keys (e.g., `feeStructures:${schoolId}:${academicYearId}`).
  - Automatically invalidate or update cache tags when master data mutations occur.

## 3. Mandatory Database Indexing
- **Index All Filtered Foreign Keys & Status Columns**:
  - Any column used in `WHERE`, `ORDER BY`, or `JOIN` conditions MUST have an index.
  - Compound indexes must match query patterns:
    - Multi-tenant lookups: `(school_id, academic_year_id, is_active)`
    - Defaulters / Invoices: `(school_id, status, due_date)`
    - Attendance: `(school_id, class_id, section_id, attendance_date)`
    - Payments: `(school_id, payment_date DESC)`

## 4. Streaming Server Components & Suspense Boundaries
- **Instant Shell Rendering (<50ms TTFB)**:
  - Do NOT block the entire page on slow queries, large tables, or aggregations.
  - Render the layout, page header, and controls immediately.
  - Wrap data-heavy sections (e.g. tables, charts, summaries) in `<Suspense fallback={<TableSkeleton />}>`.
- **Streaming over Blocking**:
  - Allow the server to stream HTML as soon as the shell is ready, streaming data blocks as queries resolve.

## 5. Bounded Queries & Pagination
- **No Unbounded `findMany()` in Production Views**:
  - Never load thousands of records directly into server memory.
  - Always apply `.limit(pageSize)` and `.offset((page - 1) * pageSize)`.
  - Default page size: 20 to 50 records.

## 6. Lean Client Bundles
- **Server Components by Default**:
  - Keep components as React Server Components (RSC) unless interactive state (`useState`, `useEffect`, event listeners) is strictly needed.
  - Push `"use client"` down to the smallest possible leaf component (e.g., `CheckoutButton.tsx`, `ExportButton.tsx`, modal toggles).
  - Avoid importing large client libraries (e.g. PDF renderers, charting engines, telemetry reporters like `WebVitalsReporter`) in root bundles; dynamic import (`next/dynamic(..., { ssr: false })`) when needed.
- **Single Responsive DOM Tree**:
  - Never mount duplicate desktop (`hidden md:block`) and mobile (`block md:hidden`) subtrees for tables or directories. Render one responsive CSS tree (`grid -> md:table`) to stay `< 1,200` DOM nodes with `CLS = 0` and pass `frontend/scripts/check-bundle-budgets.mjs`.
- **Bounded Background Prefetching**:
  - Never prefetch all routes blindly. Cap background route prefetching at **max 2 concurrent prefetches**, beginning only after initial LCP and hydration, and throttle under resource/DB pressure.

## 7. Production Environment Readiness
- **Production Build Execution**:
  - Development mode (`next dev`) compiles routes dynamically on first access, introducing 1–3 second JIT compilation delays.
  - Benchmark performance strictly against production builds (`next build && next start`) with optimized chunking, gzip/brotli compression, and precompiled route trees.

## 8. Development & Build Isolation Invariant
- **NEVER Run `next build` While `next dev` Is Running**:
  - Running a default `next build` concurrently in the same workspace purges and overwrites `.next/` with production chunk hashes, corrupting the active `next dev` server.
  - **Safe Isolated Production Build Protocol**: When `next dev` is running externally, isolate production verification builds using `NEXT_DIST_DIR=".next-verify"` invoked directly via `pnpm --filter @schoolmitra/frontend exec next build` (do **not** rely on `turbo run build`, which caches `.next/**` rather than `.next-verify/**`).
  - Always remove `frontend/.next-verify` and restore `git checkout -- frontend/tsconfig.json` cleanly after running `node frontend/scripts/check-bundle-budgets.mjs` or starting a temporary verification server.
