-- Migration 0098: UDISE+ (SDMS), PEN, APAAR ID, Encrypted Aadhaar Parity & Transfer Dropbox Alignment
-- Fully idempotent and backward-compatible. Keeps existing pen_status, apaar_id_status,
-- apaar_consent_status enums intact. name_as_per_aadhaar & dob_as_per_aadhaar store
-- AES-256-GCM ciphertext (DPDP compliant — never plaintext PII).

DO $$ BEGIN
  CREATE TYPE student_admission_type AS ENUM ('FRESH', 'TRANSFER');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE udise_transfer_status AS ENUM (
    'NOT_APPLICABLE',
    'WAITING_PREVIOUS_SCHOOL_DROPBOX',
    'READY_FOR_IMPORT',
    'IMPORTED_IN_UDISE'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE students
  ADD COLUMN IF NOT EXISTS has_aadhaar boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS name_as_per_aadhaar text,
  ADD COLUMN IF NOT EXISTS dob_as_per_aadhaar text,
  ADD COLUMN IF NOT EXISTS gender_as_per_aadhaar gender,
  ADD COLUMN IF NOT EXISTS apaar_consent_form_url text,
  ADD COLUMN IF NOT EXISTS admission_type student_admission_type NOT NULL DEFAULT 'FRESH',
  ADD COLUMN IF NOT EXISTS previous_school_udise_code text,
  ADD COLUMN IF NOT EXISTS previous_tc_number text,
  ADD COLUMN IF NOT EXISTS previous_tc_date date,
  ADD COLUMN IF NOT EXISTS udise_transfer_status udise_transfer_status NOT NULL DEFAULT 'NOT_APPLICABLE';

-- Backward-compatible backfill for existing students
UPDATE students
SET has_aadhaar = true
WHERE has_aadhaar = false
  AND aadhaar_last4 IS NOT NULL
  AND trim(aadhaar_last4) <> '';

-- Guardrail #2: Normalize empty-string APAAR IDs before creating unique partial index
UPDATE students
SET apaar_id = NULL
WHERE apaar_id IS NOT NULL
  AND trim(apaar_id) = '';

DROP INDEX IF EXISTS students_school_apaar_idx;
CREATE UNIQUE INDEX IF NOT EXISTS students_school_apaar_unique
  ON students (school_id, apaar_id)
  WHERE apaar_id IS NOT NULL AND apaar_id <> '' AND deleted_at IS NULL;

-- Outgoing TC UDISE+ Dropbox release tracking
ALTER TABLE transfer_certificates
  ADD COLUMN IF NOT EXISTS udise_dropbox_released boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS udise_dropbox_released_at timestamptz;
