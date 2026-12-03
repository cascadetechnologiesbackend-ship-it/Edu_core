-- Migration 0094: Institutional Leadership Stewardship Hierarchy & Tenant Session Versioning
BEGIN;

ALTER TABLE public.schools
  ADD COLUMN IF NOT EXISTS principal_user_id uuid;
--> statement-breakpoint

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 1;
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS roles_school_name_uidx
  ON public.roles (school_id, name)
  WHERE school_id IS NOT NULL AND deleted_at IS NULL;
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS public.school_stewardships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  seat_role public.role_name NOT NULL,
  is_acting boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  appointed_by_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  handover_from_user_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  reason text,
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by_id uuid REFERENCES public.users(id) ON DELETE SET NULL,
  revocation_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS school_stewardships_school_idx
  ON public.school_stewardships (school_id);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS school_stewardships_user_idx
  ON public.school_stewardships (user_id);
--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS school_stewardships_one_active_principal_uidx
  ON public.school_stewardships (school_id)
  WHERE (seat_role = 'PRINCIPAL' AND is_active = true AND is_acting = false);
--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON public.school_stewardships TO schoolmitra_app;
--> statement-breakpoint

ALTER TABLE public.school_stewardships ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.school_stewardships FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

DROP POLICY IF EXISTS tenant_select_policy ON public.school_stewardships;
DROP POLICY IF EXISTS tenant_insert_policy ON public.school_stewardships;
DROP POLICY IF EXISTS tenant_update_policy ON public.school_stewardships;
DROP POLICY IF EXISTS tenant_delete_policy ON public.school_stewardships;
--> statement-breakpoint

CREATE POLICY tenant_select_policy ON public.school_stewardships
  FOR SELECT USING (security.is_tenant_verified(school_id));
--> statement-breakpoint
CREATE POLICY tenant_insert_policy ON public.school_stewardships
  FOR INSERT WITH CHECK (security.is_tenant_verified(school_id));
--> statement-breakpoint
CREATE POLICY tenant_update_policy ON public.school_stewardships
  FOR UPDATE USING (security.is_tenant_verified(school_id))
  WITH CHECK (security.is_tenant_verified(school_id));
--> statement-breakpoint
CREATE POLICY tenant_delete_policy ON public.school_stewardships
  FOR DELETE USING (security.is_tenant_verified(school_id));
--> statement-breakpoint

COMMIT;
