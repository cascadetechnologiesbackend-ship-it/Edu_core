import {
  APAAR_ID_REGEX,
  PEN_NUMBER_REGEX,
  UDISE_NO_AADHAAR_SENTINEL,
  UDISE_SCHOOL_CODE_REGEX,
  type StudentAdmissionTypeValue,
  type UdiseTransferStatusValue,
} from "@schoolmitra/validators";
import type {
  ApaarConsentStatus,
  ApaarIdStatus,
  PenStatus,
} from "@schoolmitra/database/schema";

export interface StudentComplianceInput {
  admissionType: StudentAdmissionTypeValue;
  fullName: string;
  dob: string | null; // YYYY-MM-DD
  gender: string | null;
  hasAadhaar: boolean;
  nameAsPerAadhaar: string | null;
  dobAsPerAadhaar: string | null; // YYYY-MM-DD
  genderAsPerAadhaar: string | null;
  penNumber: string | null;
  udiseTransferStatus: UdiseTransferStatusValue;
  apaarConsentStatus: ApaarConsentStatus;
  apaarId: string | null;
  currentApaarIdStatus?: ApaarIdStatus | null;
}

export type DemographicParityStatus = "UNCHECKED" | "MATCHED" | "MISMATCH";

export interface StudentComplianceResult {
  demographicParityStatus: DemographicParityStatus;
  aadhaarNameMatch: boolean | null;
  aadhaarDobMatch: boolean | null;
  aadhaarGenderMatch: boolean | null;
  udiseTransferStatus: UdiseTransferStatusValue;
  penStatus: PenStatus;
  apaarIdStatus: ApaarIdStatus;
  sdmsAadhaarExportValue: string;
}

/**
 * Normalizes case and collapses repeated whitespace for Indian/South Indian
 * Aadhaar name comparison (e.g. "B. G.   Vaibhava" === "b. g. vaibhava").
 */
export function normalizePersonNameForParity(name: string | null | undefined): string {
  if (!name) return "";
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Formats YYYY-MM-DD or Date into DD/MM/YYYY for official UDISE+ SDMS exports.
 */
export function formatDateDDMMYYYY(value: string | Date | null | undefined): string {
  if (!value) return "";
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return "";
    const dd = String(value.getUTCDate()).padStart(2, "0");
    const mm = String(value.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = value.getUTCFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return "";
  return `${m[3]}/${m[2]}/${m[1]}`;
}

/**
 * Neutralizes Excel/Calc CSV formula injection for untrusted text cells.
 * Preserves numeric IDs and DD/MM/YYYY dates cleanly.
 */
export function sanitizeCsvFormulaCell(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  const s = String(raw);
  if (/^\d+$/.test(s) || /^\d{2}\/\d{2}\/\d{4}$/.test(s)) {
    return s;
  }
  if (/^[=+\-@\t\r]/.test(s)) {
    return `'${s}`;
  }
  return s;
}

/**
 * Rejects transfer admissions where previousSchoolUdiseCode equals currentSchool.udiseCode.
 */
export function assertTransferSchoolUdiseDistinct(params: {
  admissionType: StudentAdmissionTypeValue;
  previousSchoolUdiseCode: string | null | undefined;
  currentSchoolUdiseCode: string | null | undefined;
}): void {
  if (params.admissionType !== "TRANSFER") return;
  const prev = params.previousSchoolUdiseCode?.trim() || "";
  const curr = params.currentSchoolUdiseCode?.trim() || "";
  if (prev && !UDISE_SCHOOL_CODE_REGEX.test(prev)) {
    throw new Error("Previous school UDISE code must be exactly 11 numeric digits.");
  }
  if (prev && curr && prev === curr) {
    throw new Error(
      "Previous school UDISE code cannot match your current school's UDISE code for a transfer admission.",
    );
  }
}

/**
 * Deterministic UDISE+ / PEN / APAAR state evaluator mapped cleanly onto
 * Edu_core's existing pen_status, apaar_id_status, and apaar_consent_status enums.
 */
export function evaluateStudentComplianceState(
  input: StudentComplianceInput,
): StudentComplianceResult {
  const cleanPen = input.penNumber?.trim() || null;
  const hasValidPen = Boolean(cleanPen && PEN_NUMBER_REGEX.test(cleanPen));

  const cleanApaar = input.apaarId?.trim() || null;
  const hasValidApaar = Boolean(cleanApaar && APAAR_ID_REGEX.test(cleanApaar));

  // 1. Admission Type & Transfer Dropbox Defaults
  let udiseTransferStatus: UdiseTransferStatusValue = input.udiseTransferStatus;
  let penStatus: PenStatus;

  if (input.admissionType === "FRESH") {
    udiseTransferStatus = "NOT_APPLICABLE";
    penStatus = hasValidPen ? "VERIFIED" : "MISSING";
  } else {
    if (udiseTransferStatus === "NOT_APPLICABLE") {
      udiseTransferStatus = "WAITING_PREVIOUS_SCHOOL_DROPBOX";
    }
    if (!hasValidPen) {
      penStatus = "MISSING";
    } else if (udiseTransferStatus === "IMPORTED_IN_UDISE") {
      penStatus = "VERIFIED";
    } else {
      penStatus = "PENDING_SDMS_IMPORT";
    }
  }

  // 2. Demographic Parity Check (N / D / G)
  let aadhaarNameMatch: boolean | null = null;
  let aadhaarDobMatch: boolean | null = null;
  let aadhaarGenderMatch: boolean | null = null;
  let demographicParityStatus: DemographicParityStatus = "UNCHECKED";

  if (input.hasAadhaar) {
    const hasAllAadhaarFields = Boolean(
      input.nameAsPerAadhaar && input.dobAsPerAadhaar && input.genderAsPerAadhaar,
    );
    if (hasAllAadhaarFields) {
      aadhaarNameMatch =
        normalizePersonNameForParity(input.fullName) ===
        normalizePersonNameForParity(input.nameAsPerAadhaar);
      aadhaarDobMatch = (input.dob || "").trim() === (input.dobAsPerAadhaar || "").trim();
      aadhaarGenderMatch =
        (input.gender || "").trim().toUpperCase() ===
        (input.genderAsPerAadhaar || "").trim().toUpperCase();
      demographicParityStatus =
        aadhaarNameMatch && aadhaarDobMatch && aadhaarGenderMatch ? "MATCHED" : "MISMATCH";
    } else {
      demographicParityStatus = "UNCHECKED";
    }
  }

  // 3. APAAR Eligibility Auto-Derivation (existing enums preserved)
  let apaarIdStatus: ApaarIdStatus;
  if (hasValidApaar) {
    apaarIdStatus = "GENERATED";
  } else if (input.apaarConsentStatus === "OPTED_OUT") {
    apaarIdStatus = "CONSENT_REFUSED";
  } else if (!hasValidPen || penStatus !== "VERIFIED") {
    apaarIdStatus = "NOT_REQUESTED";
  } else if (!input.hasAadhaar) {
    apaarIdStatus = "NOT_REQUESTED";
  } else if (demographicParityStatus === "MISMATCH") {
    apaarIdStatus = "DEMOGRAPHIC_MISMATCH";
  } else if (input.apaarConsentStatus !== "GRANTED") {
    apaarIdStatus = "CONSENT_PENDING";
  } else if (input.currentApaarIdStatus === "PENDING_UDISE") {
    apaarIdStatus = "PENDING_UDISE";
  } else {
    apaarIdStatus = "PENDING";
  }

  return {
    demographicParityStatus,
    aadhaarNameMatch,
    aadhaarDobMatch,
    aadhaarGenderMatch,
    udiseTransferStatus,
    penStatus,
    apaarIdStatus,
    sdmsAadhaarExportValue: input.hasAadhaar ? "AVAILABLE_MASKED" : UDISE_NO_AADHAAR_SENTINEL,
  };
}
