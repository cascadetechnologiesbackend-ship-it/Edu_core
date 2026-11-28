import { withTenant } from "./tenant";
import {
  getSchoolIdentitySettings,
  type IdentityActor,
  type IdentityAuditContext,
} from "./schoolIdentitySettings";
import { decryptData } from "./encryption";
import {
  checkTenantPenUnique,
  isPenUniqueViolation,
  PEN_EXISTS_MESSAGE,
} from "./penService";
import { getLatestApaarConsentRecord } from "./apaarConsentService";
import {
  PEN_NUMBER_REGEX,
  PROHIBITED_STUDENT_IDENTITY_KEYS,
  validateApaarFormat,
  type ApaarFailureReason,
} from "@schoolmitra/validators";
import {
  students,
  schools,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database";
import { eq, and, isNull } from "drizzle-orm";

const ADMIN_OR_PRINCIPAL = new Set(["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"]);
const RECORD_APAAR_ROLES = new Set(["SCHOOL_ADMIN", "PRINCIPAL"]);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface ApaarGatewayRequest {
  schoolId: string;
  studentId: string;
  penNumber: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: string;
  aadhaarLast4: string | null;
}

export interface ApaarGateway {
  isConfigured(): boolean;
  submitRequest(
    req: ApaarGatewayRequest,
  ): Promise<{ accepted: boolean; referenceId?: string; message?: string }>;
  verifyStatus(
    referenceId: string,
  ): Promise<{
    status: "PENDING_UDISE" | "GENERATED" | "FAILED" | "NOGEN";
    apaarId?: string;
    notes?: string;
  }>;
}

export const DEFAULT_UNCONFIGURED_APAAR_GATEWAY: ApaarGateway = {
  isConfigured: () => Boolean(process.env.APAAR_GATEWAY_URL),
  submitRequest: async () => ({
    accepted: false,
    message:
      "APAAR API gateway is not configured; queued in manual UDISE+ SDMS workflow.",
  }),
  verifyStatus: async () => ({ status: "PENDING_UDISE" }),
};

/**
 * Strips any prohibited full-Aadhaar / encrypted PII keys before returning identity payloads.
 */
export function sanitizeIdentityPayload<T extends Record<string, unknown>>(
  obj: T,
): T {
  const clone = { ...obj };
  for (const key of PROHIBITED_STUDENT_IDENTITY_KEYS) {
    if (key in clone) {
      delete clone[key];
    }
  }
  return clone;
}

export type RequestApaarResult =
  | {
      success: true;
      studentId: string;
      status: "PENDING_UDISE";
      mode: "MANUAL_SDMS" | "API";
      gatewayDispatched: boolean;
    }
  | {
      success: false;
      errorCode:
        | "FORBIDDEN"
        | "STUDENT_NOT_FOUND"
        | "APAAR_OPTED_OUT"
        | "APAAR_CONSENT_REQUIRED"
        | "APAAR_CONSENT_WITHDRAWN"
        | "PEN_NOT_VERIFIED"
        | "DEMOGRAPHIC_MISMATCH"
        | "ALREADY_GENERATED"
        | "MISSING_PREREQUISITES";
      missingFields?: string[] | undefined;
      mismatchedFields?: string[] | undefined;
      error: string;
    };

/**
 * Enforces all 3 statutory prerequisites before APAAR generation / SDMS submission:
 * 1. Authoritative latest apaar_consent_records choice === OPTION_A_CONSENT
 * 2. penStatus === VERIFIED with valid 11-digit penNumber
 * 3. Aadhaar demographic parity: nameMatch && dobMatch && genderMatch (routes mismatch to DEMOGRAPHIC_MISMATCH)
 */
export async function requestApaar(
  schoolId: string,
  studentId: string,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
  gateway: ApaarGateway = DEFAULT_UNCONFIGURED_APAAR_GATEWAY,
): Promise<RequestApaarResult> {
  if (!ADMIN_OR_PRINCIPAL.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error:
        "Forbidden: Only School Admin or Principal may submit/request APAAR generation.",
    };
  }

  return withTenant(schoolId, async (tx) => {
    const stu = await tx.query.students.findFirst({
      where: and(
        eq(students.id, studentId),
        eq(students.schoolId, schoolId),
        eq(students.isActive, true),
        isNull(students.deletedAt),
      ),
      columns: {
        id: true,
        firstNameEncrypted: true,
        lastNameEncrypted: true,
        dateOfBirth: true,
        gender: true,
        aadhaarLast4: true,
        aadhaarNameMatch: true,
        aadhaarDobMatch: true,
        aadhaarGenderMatch: true,
        penNumber: true,
        penStatus: true,
        apaarId: true,
        apaarIdStatus: true,
        apaarConsentStatus: true,
      },
    });

    if (!stu) {
      return {
        success: false,
        errorCode: "STUDENT_NOT_FOUND",
        error: "Active student not found in this school.",
      };
    }

    if (
      stu.apaarIdStatus === "GENERATED" ||
      stu.apaarIdStatus === "MANUAL_OVERRIDE"
    ) {
      return {
        success: false,
        errorCode: "ALREADY_GENERATED",
        error: "Student already has a verified APAAR ID.",
      };
    }

    // Prerequisite 1: Authoritative Consent Ledger check (ORDER BY created_at DESC, id DESC LIMIT 1)
    const latestConsent = await getLatestApaarConsentRecord(schoolId, stu.id, tx);
    if (latestConsent?.consentChoice === "WITHDRAWN" || stu.apaarIdStatus === "WITHDRAWN") {
      return {
        success: false,
        errorCode: "APAAR_CONSENT_WITHDRAWN",
        error:
          "APAAR consent was withdrawn under Principal sign-off; submission is halted per DPDP Act 2023.",
      };
    }
    if (
      latestConsent?.consentChoice === "OPTION_B_REFUSED" ||
      stu.apaarConsentStatus === "OPTED_OUT" ||
      stu.apaarIdStatus === "CONSENT_REFUSED"
    ) {
      return {
        success: false,
        errorCode: "APAAR_OPTED_OUT",
        error:
          "Parent selected Option B (Consent Refused). Student must not be submitted for APAAR generation.",
      };
    }
    const consentGranted = latestConsent
      ? latestConsent.consentChoice === "OPTION_A_CONSENT"
      : stu.apaarConsentStatus === "GRANTED";
    if (!consentGranted) {
      return {
        success: false,
        errorCode: "APAAR_CONSENT_REQUIRED",
        error:
          "MoE Annexure-1 Option A parental consent (or 18+ self-consent) is required before requesting APAAR.",
      };
    }

    // Prerequisite 2: Verified 11-digit PEN
    if (
      stu.penStatus !== "VERIFIED" ||
      !stu.penNumber ||
      !PEN_NUMBER_REGEX.test(stu.penNumber)
    ) {
      return {
        success: false,
        errorCode: "PEN_NOT_VERIFIED",
        missingFields: ["penNumber"],
        error:
          "Verified 11-digit UDISE+ PEN is required before requesting APAAR generation.",
      };
    }

    // Prerequisite 3: Aadhaar / Demographic Parity + ID presence
    const mismatchedFields: string[] = [];
    if (stu.aadhaarNameMatch === false) mismatchedFields.push("aadhaarNameMatch");
    if (stu.aadhaarDobMatch === false) mismatchedFields.push("aadhaarDobMatch");
    if (stu.aadhaarGenderMatch === false) mismatchedFields.push("aadhaarGenderMatch");

    const now = new Date();
    if (mismatchedFields.length > 0) {
      await tx
        .update(students)
        .set({
          apaarIdStatus: "DEMOGRAPHIC_MISMATCH",
          apaarNotes: `Demographic parity mismatch: ${mismatchedFields.join(", ")}`,
          updatedAt: now,
        })
        .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

      await tx.insert(auditLogs).values({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "system@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "students",
        recordId: stu.id,
        purposeId: "apaar_identity",
        ipAddress: auditCtx?.ipAddress || "0.0.0.0",
        userAgent: auditCtx?.userAgent || "ApaarIdService",
        metadata: {
          action: "APAAR_DEMOGRAPHIC_MISMATCH_ROUTED",
          mismatchedFields,
        },
      });

      return {
        success: false,
        errorCode: "DEMOGRAPHIC_MISMATCH",
        mismatchedFields,
        error: `Demographic parity mismatch (${mismatchedFields.join(", ")}). Issue a parent correction slip before APAAR submission.`,
      };
    }

    const firstName = (decryptData(stu.firstNameEncrypted) || "").trim();
    const rawLast = (decryptData(stu.lastNameEncrypted) || "").trim();
    const lastName = rawLast === "." ? "" : rawLast;

    const missingFields: string[] = [];
    if (!firstName) missingFields.push("firstName");
    if (!stu.dateOfBirth) missingFields.push("dateOfBirth");
    if (!stu.gender) missingFields.push("gender");

    const hasAadhaarLast4 = Boolean(stu.aadhaarLast4 && /^\d{4}$/.test(stu.aadhaarLast4));
    const hasGuardianAltId = Boolean(
      latestConsent &&
        latestConsent.guardianIdType &&
        (latestConsent.guardianIdType !== "AADHAAR_MASKED" ||
          Boolean(latestConsent.guardianIdLast4)),
    );
    if (!hasAadhaarLast4 && !hasGuardianAltId) {
      missingFields.push("aadhaarLast4OrGuardianId");
    }
    if (stu.aadhaarNameMatch !== true) missingFields.push("aadhaarNameMatch");
    if (stu.aadhaarDobMatch !== true) missingFields.push("aadhaarDobMatch");
    if (stu.aadhaarGenderMatch !== true) missingFields.push("aadhaarGenderMatch");

    if (missingFields.length > 0) {
      return {
        success: false,
        errorCode: "MISSING_PREREQUISITES",
        missingFields,
        error: `Incomplete Aadhaar parity or demographic fields: ${missingFields.join(", ")}.`,
      };
    }

    const settings = await getSchoolIdentitySettings(schoolId, tx);
    let gatewayDispatched = false;
    if (settings.apaarMode === "API" && gateway.isConfigured()) {
      const gwRes = await gateway.submitRequest({
        schoolId,
        studentId: stu.id,
        penNumber: stu.penNumber,
        firstName,
        lastName,
        dateOfBirth: new Date(stu.dateOfBirth).toISOString().slice(0, 10),
        gender: stu.gender,
        aadhaarLast4: stu.aadhaarLast4,
      });
      gatewayDispatched = gwRes.accepted;
    }

    await tx
      .update(students)
      .set({
        apaarIdStatus: "PENDING_UDISE",
        apaarRequestedAt: now,
        apaarRequestedById: actor.userId,
        updatedAt: now,
      })
      .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "students",
      recordId: stu.id,
      purposeId: "apaar_identity",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "ApaarIdService",
      metadata: {
        action: "APAAR_REQUESTED",
        mode: settings.apaarMode,
        gatewayDispatched,
        penVerified: true,
        parityVerified: true,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: stu.id,
      eventType: "ApaarRequestedEvent",
      payload: {
        studentId: stu.id,
        mode: settings.apaarMode,
        requestedByUserId: actor.userId,
      },
      status: "PENDING",
    });

    return {
      success: true,
      studentId: stu.id,
      status: "PENDING_UDISE",
      mode: settings.apaarMode,
      gatewayDispatched,
    };
  });
}

export async function updateDemographicMatch(
  schoolId: string,
  input: {
    studentId: string;
    aadhaarNameMatch: boolean;
    aadhaarDobMatch: boolean;
    aadhaarGenderMatch: boolean;
    aadhaarLast4?: string | undefined;
    udiseEnrolledUnder?: string | undefined;
    stateStudentCode?: string | undefined;
    notes?: string | undefined;
  },
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<
  | {
      success: true;
      studentId: string;
      allMatched: boolean;
      apaarIdStatus: string;
    }
  | {
      success: false;
      errorCode: "FORBIDDEN" | "STUDENT_NOT_FOUND";
      error: string;
    }
> {
  if (!ADMIN_OR_PRINCIPAL.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error:
        "Forbidden: Only School Admin or Principal may record Aadhaar demographic parity verification.",
    };
  }

  return withTenant(schoolId, async (tx) => {
    const stu = await tx.query.students.findFirst({
      where: and(
        eq(students.id, input.studentId),
        eq(students.schoolId, schoolId),
        isNull(students.deletedAt),
      ),
      columns: {
        id: true,
        penNumber: true,
        penStatus: true,
        apaarConsentStatus: true,
        apaarIdStatus: true,
      },
    });

    if (!stu) {
      return {
        success: false,
        errorCode: "STUDENT_NOT_FOUND",
        error: "Student not found in this school.",
      };
    }

    const latestConsent = await getLatestApaarConsentRecord(schoolId, stu.id, tx);
    const isRefusedOrWithdrawn =
      latestConsent?.consentChoice === "OPTION_B_REFUSED" ||
      latestConsent?.consentChoice === "WITHDRAWN" ||
      stu.apaarConsentStatus === "OPTED_OUT" ||
      stu.apaarIdStatus === "CONSENT_REFUSED" ||
      stu.apaarIdStatus === "WITHDRAWN";

    const allMatched =
      input.aadhaarNameMatch &&
      input.aadhaarDobMatch &&
      input.aadhaarGenderMatch;

    let nextApaarStatus = stu.apaarIdStatus;
    if (
      !isRefusedOrWithdrawn &&
      stu.apaarIdStatus !== "GENERATED" &&
      stu.apaarIdStatus !== "MANUAL_OVERRIDE"
    ) {
      if (!allMatched) {
        nextApaarStatus = "DEMOGRAPHIC_MISMATCH";
      } else if (
        (latestConsent?.consentChoice === "OPTION_A_CONSENT" ||
          stu.apaarConsentStatus === "GRANTED") &&
        stu.penStatus === "VERIFIED" &&
        Boolean(stu.penNumber)
      ) {
        nextApaarStatus = "PENDING_UDISE";
      }
    }

    const now = new Date();
    const mismatchNote = !allMatched
      ? `Demographic mismatch (${[
          !input.aadhaarNameMatch ? "Name" : null,
          !input.aadhaarDobMatch ? "DOB" : null,
          !input.aadhaarGenderMatch ? "Gender" : null,
        ]
          .filter(Boolean)
          .join(", ")})`
      : input.notes?.trim() || null;

    await tx
      .update(students)
      .set({
        aadhaarNameMatch: input.aadhaarNameMatch,
        aadhaarDobMatch: input.aadhaarDobMatch,
        aadhaarGenderMatch: input.aadhaarGenderMatch,
        ...(input.aadhaarLast4 !== undefined
          ? { aadhaarLast4: input.aadhaarLast4.trim() || null }
          : {}),
        ...(input.udiseEnrolledUnder !== undefined
          ? { udiseEnrolledUnder: input.udiseEnrolledUnder.trim() || null }
          : {}),
        ...(input.stateStudentCode !== undefined
          ? { stateStudentCode: input.stateStudentCode.trim() || null }
          : {}),
        apaarIdStatus: nextApaarStatus as any,
        ...(mismatchNote !== null ? { apaarNotes: mismatchNote } : {}),
        updatedAt: now,
      })
      .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "students",
      recordId: stu.id,
      purposeId: "apaar_identity",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "ApaarIdService",
      metadata: {
        action: "AADHAAR_DEMOGRAPHIC_PARITY_UPDATED",
        allMatched,
        nextApaarStatus,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: stu.id,
      eventType: "StudentDemographicParityUpdatedEvent",
      payload: {
        studentId: stu.id,
        allMatched,
        apaarIdStatus: nextApaarStatus,
        updatedByUserId: actor.userId,
      },
      status: "PENDING",
    });

    return {
      success: true,
      studentId: stu.id,
      allMatched,
      apaarIdStatus: nextApaarStatus,
    };
  });
}

export async function buildDemographicCorrectionSlipHtml(
  schoolId: string,
  studentId: string,
): Promise<string | null> {
  return withTenant(schoolId, async (tx) => {
    const [school, stu] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
        columns: { name: true, udiseCode: true },
      }),
      tx.query.students.findFirst({
        where: and(
          eq(students.id, studentId),
          eq(students.schoolId, schoolId),
          isNull(students.deletedAt),
        ),
        columns: {
          admissionNumber: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          dateOfBirth: true,
          gender: true,
          aadhaarLast4: true,
          penNumber: true,
          aadhaarNameMatch: true,
          aadhaarDobMatch: true,
          aadhaarGenderMatch: true,
          apaarNotes: true,
        },
      }),
    ]);

    if (!school || !stu) return null;
    const first = (decryptData(stu.firstNameEncrypted) || "").trim();
    const last = (decryptData(stu.lastNameEncrypted) || "").trim();
    const fullName = `${first}${last && last !== "." ? ` ${last}` : ""}`.trim();
    const dob = stu.dateOfBirth
      ? new Date(stu.dateOfBirth).toISOString().slice(0, 10)
      : "—";

    const issues: string[] = [];
    if (stu.aadhaarNameMatch === false) issues.push("Student Name mismatch (School register vs Aadhaar / UIDAI)");
    if (stu.aadhaarDobMatch === false) issues.push("Date of Birth mismatch (School register vs Aadhaar / UIDAI)");
    if (stu.aadhaarGenderMatch === false) issues.push("Gender mismatch (School register vs Aadhaar / UIDAI)");

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>APAAR / Aadhaar Demographic Correction Slip</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #111827; max-width: 720px; margin: 24px auto; padding: 20px; border: 1px solid #cbd5e1; }
    h1 { font-size: 17px; margin: 0 0 8px; }
    .box { background: #fef2f2; border: 1px solid #fecaca; padding: 12px; border-radius: 6px; margin: 12px 0; font-size: 13px; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 13px; background: #f8fafc; padding: 12px; border-radius: 6px; }
  </style>
</head>
<body>
  <h1>Parent Correction Slip: Aadhaar & UDISE+ Demographic Parity</h1>
  <div class="meta">
    <div><strong>School:</strong> ${escapeHtml(school.name)}</div>
    <div><strong>UDISE+ Code:</strong> ${escapeHtml(school.udiseCode || "—")}</div>
    <div><strong>Student Name (School Record):</strong> ${escapeHtml(fullName)}</div>
    <div><strong>Admission #:</strong> ${escapeHtml(stu.admissionNumber)}</div>
    <div><strong>Date of Birth (School Record):</strong> ${escapeHtml(dob)}</div>
    <div><strong>Gender (School Record):</strong> ${escapeHtml(stu.gender)}</div>
    <div><strong>Masked Aadhaar Last 4:</strong> ${escapeHtml(stu.aadhaarLast4 || "Not recorded")}</div>
    <div><strong>UDISE+ PEN:</strong> ${escapeHtml(stu.penNumber || "—")}</div>
  </div>
  <div class="box">
    <strong>Fields Requiring Alignment Before APAAR Generation:</strong>
    <ul>${(issues.length > 0 ? issues : ["Verify Name, DOB, and Gender against Aadhaar card"]).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    ${stu.apaarNotes ? `<p><strong>Remarks:</strong> ${escapeHtml(stu.apaarNotes)}</p>` : ""}
  </div>
  <p style="font-size:12px;color:#475569;">Please submit a copy of your child's updated Aadhaar card (or Birth Certificate if school register needs correction) to the school office. Once aligned, APAAR generation resumes automatically.</p>
</body>
</html>`;
  });
}

export type RecordApaarInput =
  | {
      studentId: string;
      outcome: "GENERATED";
      apaarId: string;
      penNumber?: string | undefined;
      notes?: string | undefined;
    }
  | {
      studentId: string;
      outcome: "NOGEN";
      notes?: string | undefined;
    }
  | {
      studentId: string;
      outcome: "FAILED";
      mismatchReason: ApaarFailureReason;
      notes?: string | undefined;
    };

export type RecordApaarResult =
  | {
      success: true;
      studentId: string;
      apaarIdStatus: "GENERATED" | "NOGEN" | "FAILED" | "DEMOGRAPHIC_MISMATCH";
      apaarId?: string | null | undefined;
    }
  | {
      success: false;
      errorCode:
        | "FORBIDDEN"
        | "STUDENT_NOT_FOUND"
        | "INVALID_APAAR_FORMAT"
        | "INVALID_PEN"
        | "PEN_EXISTS"
        | "PEN_NOT_VERIFIED"
        | "APAAR_OPTED_OUT"
        | "APAAR_CONSENT_REQUIRED"
        | "APAAR_CONSENT_WITHDRAWN"
        | "DEMOGRAPHIC_MISMATCH"
        | "APAAR_ALREADY_GENERATED";
      error: string;
    };

/**
 * SCHOOL_ADMIN + PRINCIPAL may record first-time APAAR outcome from UDISE+ SDMS:
 * - GENERATED (requires 12 digits + school prefix regex, active OPTION_A_CONSENT, verified PEN, and no demographic mismatch)
 * - NOGEN (Aadhaar delay / pending status recorded explicitly)
 * - FAILED (demographic or technical failure)
 */
export async function recordApaar(
  schoolId: string,
  input: RecordApaarInput,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<RecordApaarResult> {
  if (!RECORD_APAAR_ROLES.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error:
        "Forbidden: Only School Admin or Principal may record UDISE+ APAAR outcomes.",
    };
  }

  try {
    return await withTenant(schoolId, async (tx) => {
      const settings = await getSchoolIdentitySettings(schoolId, tx);

      if (input.outcome === "GENERATED") {
        const fmt = validateApaarFormat(input.apaarId, settings.apaarPrefixRegex);
        if (!fmt.valid) {
          return {
            success: false,
            errorCode: "INVALID_APAAR_FORMAT",
            error: fmt.error,
          };
        }
        if (input.penNumber && !PEN_NUMBER_REGEX.test(input.penNumber.trim())) {
          return {
            success: false,
            errorCode: "INVALID_PEN",
            error: "Invalid UDISE+ PEN: Must be exactly 11 numeric digits.",
          };
        }
      }

      const stu = await tx.query.students.findFirst({
        where: and(
          eq(students.id, input.studentId),
          eq(students.schoolId, schoolId),
          isNull(students.deletedAt),
        ),
        columns: {
          id: true,
          penNumber: true,
          penStatus: true,
          apaarId: true,
          apaarIdStatus: true,
          apaarConsentStatus: true,
          aadhaarNameMatch: true,
          aadhaarDobMatch: true,
          aadhaarGenderMatch: true,
        },
      });

      if (!stu) {
        return {
          success: false,
          errorCode: "STUDENT_NOT_FOUND",
          error: "Student not found in this school.",
        };
      }

      const latestConsent = await getLatestApaarConsentRecord(schoolId, stu.id, tx);
      if (latestConsent?.consentChoice === "WITHDRAWN" || stu.apaarIdStatus === "WITHDRAWN") {
        return {
          success: false,
          errorCode: "APAAR_CONSENT_WITHDRAWN",
          error: "Cannot record APAAR outcome after Principal-signed withdrawal.",
        };
      }
      if (
        latestConsent?.consentChoice === "OPTION_B_REFUSED" ||
        stu.apaarConsentStatus === "OPTED_OUT" ||
        stu.apaarIdStatus === "CONSENT_REFUSED"
      ) {
        return {
          success: false,
          errorCode: "APAAR_OPTED_OUT",
          error: "Cannot record APAAR outcome because parent refused Option A consent.",
        };
      }

      if (
        (stu.apaarIdStatus === "GENERATED" ||
          stu.apaarIdStatus === "MANUAL_OVERRIDE") &&
        stu.apaarId
      ) {
        return {
          success: false,
          errorCode: "APAAR_ALREADY_GENERATED",
          error:
            "APAAR ID is already verified/generated. Only a Principal may use Override APAAR.",
        };
      }

      const now = new Date();
      if (input.outcome === "GENERATED") {
        const consentGranted = latestConsent
          ? latestConsent.consentChoice === "OPTION_A_CONSENT"
          : stu.apaarConsentStatus === "GRANTED";
        if (!consentGranted) {
          return {
            success: false,
            errorCode: "APAAR_CONSENT_REQUIRED",
            error:
              "MoE Annexure-1 Option A consent is required before recording GENERATED APAAR ID.",
          };
        }

        const effectivePen = input.penNumber?.trim() || stu.penNumber;
        if (!effectivePen || !PEN_NUMBER_REGEX.test(effectivePen)) {
          return {
            success: false,
            errorCode: "PEN_NOT_VERIFIED",
            error:
              "Verified 11-digit UDISE+ PEN is required before recording a GENERATED APAAR ID.",
          };
        }

        if (input.penNumber) {
          const uniq = await checkTenantPenUnique(
            schoolId,
            effectivePen,
            stu.id,
            tx,
          );
          if (!uniq.unique) {
            return {
              success: false,
              errorCode: "PEN_EXISTS",
              error: PEN_EXISTS_MESSAGE,
            };
          }
        } else if (stu.penStatus !== "VERIFIED") {
          return {
            success: false,
            errorCode: "PEN_NOT_VERIFIED",
            error: "Student PEN must be verified before recording GENERATED APAAR ID.",
          };
        }

        if (
          stu.aadhaarNameMatch === false ||
          stu.aadhaarDobMatch === false ||
          stu.aadhaarGenderMatch === false
        ) {
          return {
            success: false,
            errorCode: "DEMOGRAPHIC_MISMATCH",
            error:
              "Student has an unresolved Aadhaar demographic parity mismatch. Resolve parity first or request Principal override.",
          };
        }

        const cleanApaar = input.apaarId.trim();
        await tx
          .update(students)
          .set({
            apaarId: cleanApaar,
            apaarIdStatus: "GENERATED",
            apaarVerifiedById: actor.userId,
            apaarNotes: input.notes?.trim() || null,
            sdmsProfileSyncAt: now,
            ...(input.penNumber
              ? { penNumber: effectivePen, penStatus: "VERIFIED" }
              : {}),
            updatedAt: now,
          })
          .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

        await tx.insert(auditLogs).values({
          schoolId,
          userId: actor.userId,
          userEmail: actor.email || "system@schoolmitra.internal",
          userRole: actor.role,
          action: "WRITE",
          tableName: "students",
          recordId: stu.id,
          purposeId: "apaar_identity",
          ipAddress: auditCtx?.ipAddress || "0.0.0.0",
          userAgent: auditCtx?.userAgent || "ApaarIdService",
          metadata: {
            action: "APAAR_GENERATED_RECORDED",
            apaarIdLast4: cleanApaar.slice(-4),
            penUpdated: Boolean(input.penNumber),
          },
        });

        await tx.insert(domainEvents).values({
          schoolId,
          aggregateId: stu.id,
          eventType: "ApaarGeneratedEvent",
          payload: {
            studentId: stu.id,
            verifiedByUserId: actor.userId,
          },
          status: "PENDING",
        });

        return {
          success: true,
          studentId: stu.id,
          apaarIdStatus: "GENERATED",
          apaarId: cleanApaar,
        };
      }

      if (input.outcome === "NOGEN") {
        const nogenNote =
          input.notes?.trim() ||
          "NOGEN: Deferred due to pending Aadhaar update or demographic processing.";
        await tx
          .update(students)
          .set({
            apaarIdStatus: "NOGEN",
            apaarNotes: nogenNote,
            updatedAt: now,
          })
          .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

        await tx.insert(auditLogs).values({
          schoolId,
          userId: actor.userId,
          userEmail: actor.email || "system@schoolmitra.internal",
          userRole: actor.role,
          action: "WRITE",
          tableName: "students",
          recordId: stu.id,
          purposeId: "apaar_identity",
          ipAddress: auditCtx?.ipAddress || "0.0.0.0",
          userAgent: auditCtx?.userAgent || "ApaarIdService",
          metadata: {
            action: "APAAR_NOGEN_RECORDED",
            notes: nogenNote,
          },
        });

        await tx.insert(domainEvents).values({
          schoolId,
          aggregateId: stu.id,
          eventType: "ApaarNogenRecordedEvent",
          payload: {
            studentId: stu.id,
            recordedByUserId: actor.userId,
            notes: nogenNote,
          },
          status: "PENDING",
        });

        return {
          success: true,
          studentId: stu.id,
          apaarIdStatus: "NOGEN",
          apaarId: stu.apaarId,
        };
      }

      // outcome === "FAILED"
      const isMismatchReason =
        input.mismatchReason === "NAME_MISMATCH" ||
        input.mismatchReason === "DOB_MISMATCH" ||
        input.mismatchReason === "GENDER_MISMATCH" ||
        input.mismatchReason === "AADHAAR_MISMATCH";
      const nextStatus: "DEMOGRAPHIC_MISMATCH" | "FAILED" = isMismatchReason
        ? "DEMOGRAPHIC_MISMATCH"
        : "FAILED";
      const structuredNote =
        `[${input.mismatchReason}] ${input.notes?.trim() || "Demographic details mismatch on UDISE+ portal"}`.trim();

      await tx
        .update(students)
        .set({
          apaarIdStatus: nextStatus,
          apaarNotes: structuredNote,
          ...(input.mismatchReason === "NAME_MISMATCH"
            ? { aadhaarNameMatch: false }
            : {}),
          ...(input.mismatchReason === "DOB_MISMATCH"
            ? { aadhaarDobMatch: false }
            : {}),
          ...(input.mismatchReason === "GENDER_MISMATCH"
            ? { aadhaarGenderMatch: false }
            : {}),
          updatedAt: now,
        })
        .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

      await tx.insert(auditLogs).values({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email || "system@schoolmitra.internal",
        userRole: actor.role,
        action: "WRITE",
        tableName: "students",
        recordId: stu.id,
        purposeId: "apaar_identity",
        ipAddress: auditCtx?.ipAddress || "0.0.0.0",
        userAgent: auditCtx?.userAgent || "ApaarIdService",
        metadata: {
          action: "APAAR_FAILED_RECORDED",
          mismatchReason: input.mismatchReason,
          nextStatus,
        },
      });

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: stu.id,
        eventType: "ApaarFailedEvent",
        payload: {
          studentId: stu.id,
          mismatchReason: input.mismatchReason,
          nextStatus,
          recordedByUserId: actor.userId,
        },
        status: "PENDING",
      });

      return {
        success: true,
        studentId: stu.id,
        apaarIdStatus: nextStatus,
        apaarId: stu.apaarId,
      };
    });
  } catch (err) {
    if (isPenUniqueViolation(err)) {
      return {
        success: false,
        errorCode: "PEN_EXISTS",
        error: PEN_EXISTS_MESSAGE,
      };
    }
    throw err;
  }
}

export type OverrideApaarResult =
  | {
      success: true;
      studentId: string;
      apaarId: string;
      apaarIdStatus: "MANUAL_OVERRIDE";
    }
  | {
      success: false;
      errorCode:
        | "FORBIDDEN"
        | "STUDENT_NOT_FOUND"
        | "INVALID_APAAR_FORMAT"
        | "NOTES_REQUIRED";
      error: string;
    };

/**
 * Strictly PRINCIPAL ONLY: sets MANUAL_OVERRIDE when replacing an existing GENERATED APAAR ID
 * or performing manual exception override.
 */
export async function overrideApaar(
  schoolId: string,
  input: { studentId: string; apaarId: string; notes: string },
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<OverrideApaarResult> {
  if (actor.role !== "PRINCIPAL") {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error:
        "Forbidden: Only the Principal may perform a manual APAAR ID override.",
    };
  }

  const cleanNotes = (input.notes || "").trim();
  if (cleanNotes.length < 3) {
    return {
      success: false,
      errorCode: "NOTES_REQUIRED",
      error: "An explicit audit reason is required for manual APAAR override.",
    };
  }

  return withTenant(schoolId, async (tx) => {
    const settings = await getSchoolIdentitySettings(schoolId, tx);
    const fmt = validateApaarFormat(input.apaarId, settings.apaarPrefixRegex);
    if (!fmt.valid) {
      return {
        success: false,
        errorCode: "INVALID_APAAR_FORMAT",
        error: fmt.error,
      };
    }

    const stu = await tx.query.students.findFirst({
      where: and(
        eq(students.id, input.studentId),
        eq(students.schoolId, schoolId),
        isNull(students.deletedAt),
      ),
      columns: { id: true, apaarId: true, apaarIdStatus: true },
    });

    if (!stu) {
      return {
        success: false,
        errorCode: "STUDENT_NOT_FOUND",
        error: "Student not found in this school.",
      };
    }

    const now = new Date();
    await tx
      .update(students)
      .set({
        apaarId: fmt.normalized,
        apaarIdStatus: "MANUAL_OVERRIDE",
        apaarVerifiedById: actor.userId,
        apaarNotes: cleanNotes,
        sdmsProfileSyncAt: now,
        updatedAt: now,
      })
      .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "principal@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "students",
      recordId: stu.id,
      purposeId: "apaar_identity",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "ApaarIdService",
      metadata: {
        action: "APAAR_MANUAL_OVERRIDE",
        previousStatus: stu.apaarIdStatus,
        newStatus: "MANUAL_OVERRIDE",
        notes: cleanNotes,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: stu.id,
      eventType: "ApaarOverriddenEvent",
      payload: {
        studentId: stu.id,
        overriddenByUserId: actor.userId,
        previousStatus: stu.apaarIdStatus,
      },
      status: "PENDING",
    });

    return {
      success: true,
      studentId: stu.id,
      apaarId: fmt.normalized,
      apaarIdStatus: "MANUAL_OVERRIDE",
    };
  });
}

export const ApaarIdService = {
  sanitizeIdentityPayload,
  requestApaar,
  updateDemographicMatch,
  buildDemographicCorrectionSlipHtml,
  recordApaar,
  overrideApaar,
};
