-- WP12a: Board Profiles & Multi-Board Class Linkage
-- Migration 0083

-- ─── board_profiles ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "board_profiles" (
  "id"                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"           uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "board"               "board" NOT NULL,
  "udise_code"          text,
  "affiliation_number"  text,
  "board_school_code"   text,
  "exam_center_code"    text,
  "index_number"        text,
  "state_portal_code"   text,
  "cwsn_portal_enabled" boolean NOT NULL DEFAULT false,
  "settings"            jsonb NOT NULL DEFAULT '{}'::jsonb,
  "is_active"           boolean NOT NULL DEFAULT true,
  "created_at"          timestamptz NOT NULL DEFAULT now(),
  "updated_at"          timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "board_profiles_school_board_uidx"
  ON "board_profiles"("school_id", "board");

CREATE UNIQUE INDEX IF NOT EXISTS "board_profiles_one_active_per_school_uidx"
  ON "board_profiles"("school_id")
  WHERE "is_active" = true;

-- ─── class_boards ─────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "class_boards" (
  "id"         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id"  uuid NOT NULL REFERENCES "schools"("id") ON DELETE RESTRICT,
  "class_id"   uuid NOT NULL REFERENCES "classes"("id") ON DELETE CASCADE,
  "board"      "board" NOT NULL,
  "is_active"  boolean NOT NULL DEFAULT true,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "class_boards_school_class_uidx"
  ON "class_boards"("school_id", "class_id");

-- ─── RLS: board_profiles, class_boards ────────────────────────────────────────

ALTER TABLE "board_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "board_profiles" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "board_profiles_tenant_isolation" ON "board_profiles";
CREATE POLICY "board_profiles_tenant_isolation"
  ON "board_profiles" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

ALTER TABLE "class_boards" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "class_boards" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "class_boards_tenant_isolation" ON "class_boards";
CREATE POLICY "class_boards_tenant_isolation"
  ON "class_boards" FOR ALL
  USING (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid)
  WITH CHECK (school_id = NULLIF(current_setting('app.current_school_id', true), '')::uuid);

DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "board_profiles", "class_boards" TO schoolmitra_app;
EXCEPTION WHEN undefined_object THEN null;
END $$;
DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "board_profiles", "class_boards" TO authenticated;
EXCEPTION WHEN undefined_object THEN null;
END $$;
DO $$ BEGIN
  GRANT SELECT, INSERT, UPDATE, DELETE ON "board_profiles", "class_boards" TO app_user;
EXCEPTION WHEN undefined_object THEN null;
END $$;

-- ─── Safe Backfill from schools (only 11-digit UDISE codes) ───────────────────

INSERT INTO "board_profiles" ("school_id", "board", "udise_code", "is_active")
SELECT
  s."id",
  s."board",
  CASE
    WHEN s."udise_code" ~ '^\d{11}$' THEN s."udise_code"
    ELSE NULL
  END,
  true
FROM "schools" s
WHERE NOT EXISTS (
  SELECT 1 FROM "board_profiles" bp
  WHERE bp."school_id" = s."id" AND bp."board" = s."board"
)
ON CONFLICT DO NOTHING;
