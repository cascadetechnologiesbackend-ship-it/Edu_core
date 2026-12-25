import { and, eq, isNull } from "drizzle-orm";
import {
  auditLogs,
  classes,
  schools,
  sections,
  students,
} from "@schoolmitra/database/schema";
import {
  aadhaarParitySyncSchema,
  type AadhaarParitySyncInput,
  UDISE_NO_AADHAAR_SENTINEL,
} from "@schoolmitra/validators";
import { withTenant } from "../tenant";
import { computeSearchHash, decryptData, encryptData } from "../encryption";
import {
  evaluateStudentComplianceState,
  formatDateDDMMYYYY,
  sanitizeCsvFormulaCell,
} from "./complianceStateMachine";
import { stripParentMismatchFlag } from "./parentDigitalConsentService";

const COMPLIANCE_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) ?? "";
  } catch {
    return "";
  }
}

/**
 * Saves encrypted Aadhaar N/D/G parity fields on `students` (AES-256-GCM ciphertext,
 * never plaintext PII) and optionally syncs school record fields using an explicit
 * confirmed firstName/lastName split. Zero plaintext PII written to `auditLogs`.
 */
export async function syncStudentToAadhaarParity(
  schoolId: string,
  rawInput: AadhaarParitySyncInput,
  actor: { id: string; email: string; role: string },
) {
  if (!COMPLIANCE_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only Admin or Principal may sync Aadhaar demographic parity.");
  }
  const input = aadhaarParitySyncSchema.parse(rawInput);

  return await withTenant(schoolId, async (tx) => {
    const existing = await tx.query.students.findFirst({
      where: and(
        eq(students.id, input.studentId),
        eq(students.schoolId, schoolId),
        isNull(students.deletedAt),
      ),
    });
    if (!existing) {
      throw new Error("NOT_FOUND: Student not found.");
    }

    const currentFirst = safeDecrypt(existing.firstNameEncrypted);
    const currentLast = safeDecrypt(existing.lastNameEncrypted);
    const currentFull = [currentFirst, currentLast].filter(Boolean).join(" ").trim();
    const currentDob = existing.dateOfBirth
      ? existing.dateOfBirth.toISOString().slice(0, 10)
      : "";

    const changedFields: string[] = [
      "name_as_per_aadhaar",
      "dob_as_per_aadhaar",
      "gender_as_per_aadhaar",
    ];

    let nextFirst = currentFirst;
    let nextLast = currentLast;
    let nextDob = currentDob;
    let nextGender = existing.gender;

    const patch: Record<string, any> = {
      hasAadhaar: true,
      nameAsPerAadhaar: encryptData(input.nameAsPerAadhaar),
      dobAsPerAadhaar: encryptData(input.dobAsPerAadhaar),
      genderAsPerAadhaar: input.genderAsPerAadhaar,
      updatedAt: new Date(),
    };

    if (input.syncSchoolRecord) {
      if (!input.confirmedFirstName || !input.confirmedLastName) {
        throw new Error(
          "Please confirm both First Name and Last Name split before syncing the school record to Aadhaar.",
        );
      }
      nextFirst = input.confirmedFirstName.trim();
      nextLast = input.confirmedLastName.trim();
      nextDob = input.dobAsPerAadhaar;
      nextGender = input.genderAsPerAadhaar;

      patch.firstNameEncrypted = encryptData(nextFirst);
      patch.firstNameSearchHash = computeSearchHash(nextFirst);
      patch.lastNameEncrypted = encryptData(nextLast);
      patch.lastNameSearchHash = computeSearchHash(nextLast);
      patch.dateOfBirth = new Date(`${nextDob}T00:00:00.000Z`);
      patch.gender = nextGender;
      changedFields.push("firstName", "lastName", "dateOfBirth", "gender");
    }

    const nextFull = [nextFirst, nextLast].filter(Boolean).join(" ").trim() || currentFull;
    const state = evaluateStudentComplianceState({
      admissionType: existing.admissionType,
      fullName: nextFull,
      dob: nextDob || null,
      gender: nextGender,
      hasAadhaar: true,
      nameAsPerAadhaar: input.nameAsPerAadhaar,
      dobAsPerAadhaar: input.dobAsPerAadhaar,
      genderAsPerAadhaar: input.genderAsPerAadhaar,
      penNumber: existing.penNumber,
      udiseTransferStatus: existing.udiseTransferStatus,
      apaarConsentStatus: existing.apaarConsentStatus,
      apaarId: existing.apaarId,
      currentApaarIdStatus: existing.apaarIdStatus,
    });

    patch.aadhaarNameMatch = state.aadhaarNameMatch;
    patch.aadhaarDobMatch = state.aadhaarDobMatch;
    patch.aadhaarGenderMatch = state.aadhaarGenderMatch;
    patch.apaarIdStatus = state.apaarIdStatus;
    if (state.demographicParityStatus === "MATCHED") {
      patch.apaarNotes = stripParentMismatchFlag(existing.apaarNotes);
    }

    await tx
      .update(students)
      .set(patch)
      .where(and(eq(students.id, existing.id), eq(students.schoolId, schoolId)));

    // DPDP-safe audit log: field names & actor ONLY — zero plaintext PII
    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.id,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "students",
      recordId: existing.id,
      ipAddress: "system",
      userAgent: "schoolmitra-erp",
      metadata: {
        event: input.syncSchoolRecord
          ? "AADHAAR_PARITY_SYNCED_TO_SCHOOL_RECORD"
          : "AADHAAR_PARITY_UPDATED",
        changedFields,
        demographicParityStatus: state.demographicParityStatus,
      },
    });

    return {
      success: true as const,
      demographicParityStatus: state.demographicParityStatus,
      aadhaarNameMatch: state.aadhaarNameMatch,
      aadhaarDobMatch: state.aadhaarDobMatch,
      aadhaarGenderMatch: state.aadhaarGenderMatch,
      apaarIdStatus: state.apaarIdStatus,
    };
  });
}

/**
 * Generates an official UDISE+ SDMS bulk upload CSV with:
 * - 999999999999 sentinel when hasAadhaar = false
 * - DD/MM/YYYY date formatting
 * - Excel/Calc formula injection sanitization
 * Sequential queries inside withTenant(schoolId) to avoid pg.Pool self-deadlock.
 */
export async function generateUdiseSdmsExportCsv(
  schoolId: string,
  classId?: string | null,
) {
  return await withTenant(schoolId, async (tx) => {
    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { id: true, name: true, udiseCode: true },
    });

    const rows = await tx.query.students.findMany({
      where: classId
        ? and(
            eq(students.schoolId, schoolId),
            eq(students.currentClassId, classId),
            eq(students.isActive, true),
            isNull(students.deletedAt),
          )
        : and(
            eq(students.schoolId, schoolId),
            eq(students.isActive, true),
            isNull(students.deletedAt),
          ),
    });

    const classRows = await tx.query.classes.findMany({
      where: eq(classes.schoolId, schoolId),
      columns: { id: true, displayName: true },
    });
    const sectionRows = await tx.query.sections.findMany({
      where: eq(sections.schoolId, schoolId),
      columns: { id: true, name: true },
    });
    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
    const sectionMap = new Map(sectionRows.map((s) => [s.id, s.name]));

    const headers = [
      "School_UDISE_Code",
      "Admission_Number",
      "Admission_Type",
      "PEN_Number",
      "PEN_Status",
      "APAAR_ID",
      "APAAR_Status",
      "Consent_Status",
      "Class",
      "Section",
      "Student_Name",
      "DOB_DDMMYYYY",
      "Gender",
      "Aadhaar_Status_Or_Sentinel",
      "Aadhaar_Last_4",
      "Previous_School_UDISE",
      "Previous_TC_Number",
      "UDISE_Transfer_Status",
    ];

    const escCsv = (val: string | number | null | undefined) => {
      const safe = sanitizeCsvFormulaCell(val);
      return `"${safe.replace(/"/g, '""')}"`;
    };

    const csvLines = [headers.join(",")];
    for (const s of rows) {
      const fullName = [
        safeDecrypt(s.firstNameEncrypted),
        safeDecrypt(s.lastNameEncrypted),
      ]
        .filter(Boolean)
        .join(" ")
        .trim();
      const dobRaw = s.dateOfBirth
        ? s.dateOfBirth.toISOString().slice(0, 10)
        : "";
      const aadhaarVal = s.hasAadhaar
        ? `XXXX-XXXX-${s.aadhaarLast4 || "XXXX"}`
        : UDISE_NO_AADHAAR_SENTINEL;

      csvLines.push(
        [
          school?.udiseCode || "",
          s.admissionNumber,
          s.admissionType,
          s.penNumber || "",
          s.penStatus,
          s.apaarId || "",
          s.apaarIdStatus,
          s.apaarConsentStatus,
          (s.currentClassId && classMap.get(s.currentClassId)) || "",
          (s.currentSectionId && sectionMap.get(s.currentSectionId)) || "",
          fullName,
          formatDateDDMMYYYY(dobRaw),
          s.gender,
          aadhaarVal,
          s.hasAadhaar ? s.aadhaarLast4 || "" : "",
          s.previousSchoolUdiseCode || "",
          s.previousTcNumber || "",
          s.udiseTransferStatus,
        ]
          .map(escCsv)
          .join(","),
      );
    }

    return {
      filename: `udise-sdms-export-${new Date().toISOString().slice(0, 10)}.csv`,
      schoolUdiseCode: school?.udiseCode ?? null,
      rowCount: rows.length,
      csv: csvLines.join("\r\n"),
    };
  });
}
