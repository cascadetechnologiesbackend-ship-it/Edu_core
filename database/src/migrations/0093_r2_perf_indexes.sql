-- no-transaction
-- Migration 0093: R2 Hot-Path Performance Indexes (Additive, Index-Only)
--
-- EXECUTION MODE (NON-TRANSACTIONAL):
--   PostgreSQL forbids `CREATE INDEX CONCURRENTLY` inside a transaction block (SQLSTATE 25001).
--   Run via `pnpm --filter @schoolmitra/database db:migrate` (handled in autocommit mode by
--   `database/src/migrationRunner.ts`) or directly with `psql` outside BEGIN...COMMIT.
--
-- RECOVERY ON FAILURE:
--   If a concurrent index build is interrupted (lock timeout, cancellation, or connection drop),
--   PostgreSQL may retain an unusable INVALID index (`pg_index.indisvalid = false`).
--   Inspect and clean up before retrying:
--     SELECT n.nspname, c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
--     JOIN pg_namespace n ON n.oid = c.relnamespace WHERE NOT i.indisvalid;
--     DROP INDEX CONCURRENTLY IF EXISTS public.<index_name>;
--
-- ROLLBACK:
--   DROP INDEX CONCURRENTLY IF EXISTS public.students_school_created_idx;
--   DROP INDEX CONCURRENTLY IF EXISTS public.student_attendance_school_section_date_idx;
--   DROP INDEX CONCURRENTLY IF EXISTS public.student_attendance_school_student_date_idx;
--   DROP INDEX CONCURRENTLY IF EXISTS public.fee_payments_school_active_date_idx;

CREATE INDEX CONCURRENTLY IF NOT EXISTS students_school_created_idx
  ON public.students USING btree (school_id, created_at DESC);
--> statement-breakpoint

CREATE INDEX CONCURRENTLY IF NOT EXISTS student_attendance_school_section_date_idx
  ON public.student_attendance USING btree (school_id, section_id, attendance_date);
--> statement-breakpoint

CREATE INDEX CONCURRENTLY IF NOT EXISTS student_attendance_school_student_date_idx
  ON public.student_attendance USING btree (school_id, student_id, attendance_date DESC);
--> statement-breakpoint

CREATE INDEX CONCURRENTLY IF NOT EXISTS fee_payments_school_active_date_idx
  ON public.fee_payments USING btree (school_id, payment_date DESC, id DESC)
  WHERE (is_cancelled = false AND status <> 'REVERSED');
