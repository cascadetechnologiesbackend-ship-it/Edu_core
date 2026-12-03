-- Migration 0095: Employee Code Governance, Driver-Staff Linkage & Immutability Guard
BEGIN;

ALTER TABLE public.schools
  ADD COLUMN IF NOT EXISTS employee_code_config jsonb;
--> statement-breakpoint

ALTER TABLE public.drivers
  ADD COLUMN IF NOT EXISTS staff_id uuid REFERENCES public.staff(id) ON DELETE RESTRICT;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS drivers_staff_idx
  ON public.drivers (staff_id);
--> statement-breakpoint

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'drivers_staff_unique'
  ) THEN
    ALTER TABLE public.drivers ADD CONSTRAINT drivers_staff_unique UNIQUE (staff_id);
  END IF;
END $$;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS staff_school_code_lower_uidx
  ON public.staff (school_id, LOWER(employee_code));
--> statement-breakpoint

CREATE OR REPLACE FUNCTION public.prevent_staff_employee_code_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.employee_code IS DISTINCT FROM OLD.employee_code THEN
    RAISE EXCEPTION 'staff.employee_code is immutable once assigned (old: %, new: %)',
      OLD.employee_code, NEW.employee_code
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_staff_employee_code_immutable ON public.staff;
--> statement-breakpoint
CREATE TRIGGER trg_staff_employee_code_immutable
  BEFORE UPDATE OF employee_code ON public.staff
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_staff_employee_code_mutation();
--> statement-breakpoint

COMMIT;
