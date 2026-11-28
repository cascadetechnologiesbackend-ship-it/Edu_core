-- Migration 0072: WP1 Delta — Lab Category, Wheelchair CWSN Accessibility & School UDISE Nullability

BEGIN;

DO $$ BEGIN
  CREATE TYPE lab_category_enum AS ENUM (
    'NONE',
    'PHYSICS',
    'CHEMISTRY',
    'BIOLOGY',
    'COMPUTER',
    'COMPOSITE',
    'VOCATIONAL',
    'LANGUAGE'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "rooms"
  ADD COLUMN IF NOT EXISTS "lab_category" lab_category_enum NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS "is_wheelchair_accessible" boolean NOT NULL DEFAULT false;

-- Normalize any hypothetical invalid combinations defensively before enforcing CHECK (BL2)
UPDATE "rooms"
SET "lab_category" = 'NONE'
WHERE "room_type" <> 'LAB' AND "lab_category" <> 'NONE';

ALTER TABLE "rooms"
  DROP CONSTRAINT IF EXISTS "rooms_lab_category_type_check";

ALTER TABLE "rooms"
  ADD CONSTRAINT "rooms_lab_category_type_check"
  CHECK ("room_type" = 'LAB' OR "lab_category" = 'NONE');

CREATE INDEX IF NOT EXISTS "rooms_school_accessible_idx"
  ON "rooms" ("school_id", "is_active", "is_exam_usable", "is_wheelchair_accessible", "floor");

-- WP1 School UDISE: store nullable 11-digit UDISE+ code on schools master
ALTER TABLE "schools"
  ALTER COLUMN "udise_code" DROP NOT NULL;

COMMIT;
