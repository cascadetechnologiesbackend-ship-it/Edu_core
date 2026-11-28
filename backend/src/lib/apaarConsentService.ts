import { withTenant, type TenantTransaction } from "./tenant";
import { decryptData } from "./encryption";
import { sendEmail } from "./email";
import {
  getSchoolIdentitySettings,
  type IdentityActor,
  type IdentityAuditContext,
} from "./schoolIdentitySettings";
import {
  type ApaarConsentChoiceValue,
  type GuardianIdTypeValue,
  type GuardianRelationshipValue,
} from "@schoolmitra/validators";
import {
  students,
  schools,
  apaarConsentRecords,
  consentRecords,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database";
import { and, desc, eq, isNull } from "drizzle-orm";

const CONSENT_WRITE_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "PARENT",
  "STUDENT",
]);

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function calculateAgeYears(dob: Date, asOf: Date = new Date()): number {
  let age = asOf.getUTCFullYear() - dob.getUTCFullYear();
  const mDiff = asOf.getUTCMonth() - dob.getUTCMonth();
  if (mDiff < 0 || (mDiff === 0 && asOf.getUTCDate() < dob.getUTCDate())) {
    age -= 1;
  }
  return age;
}

/**
 * Resolves the latest MoE Annexure-1 ledger row strictly via:
 * ORDER BY created_at DESC, id DESC LIMIT 1
 */
export async function getLatestApaarConsentRecord(
  schoolId: string,
  studentId: string,
  tx: TenantTransaction,
): Promise<typeof apaarConsentRecords.$inferSelect | null> {
  const row = await tx.query.apaarConsentRecords.findFirst({
    where: and(
      eq(apaarConsentRecords.schoolId, schoolId),
      eq(apaarConsentRecords.studentId, studentId),
    ),
    orderBy: [
      desc(apaarConsentRecords.createdAt),
      desc(apaarConsentRecords.id),
    ],
  });
  return row ?? null;
}

export interface RecordApaarConsentInput {
  studentId: string;
  consentChoice: "OPTION_A_CONSENT" | "OPTION_B_REFUSED";
  thirdPartyServicesOptIn?: boolean | undefined;
  isSelfConsent?: boolean | undefined;
  consentingGuardianName: string;
  guardianRelationship: GuardianRelationshipValue;
  guardianIdType: GuardianIdTypeValue;
  guardianIdLast4?: string | undefined;
  bilingualLanguageCode?: string | undefined;
  signedAt?: string | undefined;
  signedPlace?: string | undefined;
  signedDocumentS3Key?: string | undefined;
}

export type RecordApaarConsentResult =
  | {
      success: true;
      recordId: string;
      studentId: string;
      consentChoice: "OPTION_A_CONSENT" | "OPTION_B_REFUSED";
      apaarConsentStatus: "GRANTED" | "OPTED_OUT";
      apaarIdStatus: string;
    }
  | {
      success: false;
      errorCode:
        | "FORBIDDEN"
        | "STUDENT_NOT_FOUND"
        | "SELF_CONSENT_UNDERAGE"
        | "GUARDIAN_NAME_REQUIRED";
      error: string;
    };

export async function recordApaarConsent(
  schoolId: string,
  input: RecordApaarConsentInput,
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
): Promise<RecordApaarConsentResult> {
  if (!CONSENT_WRITE_ROLES.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error: "Forbidden: Role cannot record APAAR Annexure-1 consent.",
    };
  }

  const guardianName = (input.consentingGuardianName || "").trim();
  if (guardianName.length < 2) {
    return {
      success: false,
      errorCode: "GUARDIAN_NAME_REQUIRED",
      error: "Consenting guardian or self-consenting student name is required.",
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
        academicYearId: true,
        dateOfBirth: true,
        primaryParentUserId: true,
        userId: true,
        penNumber: true,
        penStatus: true,
        aadhaarNameMatch: true,
        aadhaarDobMatch: true,
        aadhaarGenderMatch: true,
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

    if (actor.role === "PARENT" && stu.primaryParentUserId !== actor.userId) {
      return {
        success: false,
        errorCode: "FORBIDDEN",
        error: "Forbidden: Parent is not linked as guardian for this student.",
      };
    }
    if (actor.role === "STUDENT" && stu.userId !== actor.userId) {
      return {
        success: false,
        errorCode: "FORBIDDEN",
        error: "Forbidden: Student may only record their own 18+ consent.",
      };
    }

    const isSelfConsent =
      Boolean(input.isSelfConsent) || input.guardianRelationship === "SELF";
    if (isSelfConsent) {
      const dob = stu.dateOfBirth ? new Date(stu.dateOfBirth) : null;
      const age = dob ? calculateAgeYears(dob) : 0;
      if (age < 18) {
        return {
          success: false,
          errorCode: "SELF_CONSENT_UNDERAGE",
          error:
            "MoE Annexure-1 prohibits self-consent for minor students under 18 years. Parent or Legal Guardian consent is required.",
        };
      }
    }

    const signedAtIso =
      input.signedAt && /^\d{4}-\d{2}-\d{2}$/.test(input.signedAt)
        ? input.signedAt
        : new Date().toISOString().slice(0, 10);
    const consentDt = new Date(`${signedAtIso}T00:00:00Z`);
    const now = new Date();
    const isConsent = input.consentChoice === "OPTION_A_CONSENT";

    const [ledgerRow] = await tx
      .insert(apaarConsentRecords)
      .values({
        schoolId,
        studentId: stu.id,
        academicYearId: stu.academicYearId,
        consentChoice: input.consentChoice,
        thirdPartyServicesOptIn: isConsent
          ? Boolean(input.thirdPartyServicesOptIn)
          : false,
        isSelfConsent,
        consentingGuardianName: guardianName,
        guardianRelationship: isSelfConsent ? "SELF" : input.guardianRelationship,
        guardianIdType: input.guardianIdType,
        guardianIdLast4: input.guardianIdLast4?.trim() || null,
        bilingualLanguageCode: input.bilingualLanguageCode?.trim() || "hi",
        signedAt: signedAtIso,
        signedPlace: input.signedPlace?.trim() || null,
        signedDocumentS3Key: input.signedDocumentS3Key?.trim() || null,
        recordedByUserId: actor.userId,
        updatedAt: now,
      })
      .returning({ id: apaarConsentRecords.id });

    const nextApaarConsentStatus = isConsent ? "GRANTED" : "OPTED_OUT";
    let nextApaarIdStatus = stu.apaarIdStatus;

    if (!isConsent) {
      nextApaarIdStatus = "CONSENT_REFUSED";
    } else if (
      stu.apaarIdStatus !== "GENERATED" &&
      stu.apaarIdStatus !== "MANUAL_OVERRIDE"
    ) {
      const anyMismatch =
        stu.aadhaarNameMatch === false ||
        stu.aadhaarDobMatch === false ||
        stu.aadhaarGenderMatch === false;
      const allMatched =
        stu.aadhaarNameMatch === true &&
        stu.aadhaarDobMatch === true &&
        stu.aadhaarGenderMatch === true;
      const hasVerifiedPen =
        stu.penStatus === "VERIFIED" && Boolean(stu.penNumber);

      if (anyMismatch) {
        nextApaarIdStatus = "DEMOGRAPHIC_MISMATCH";
      } else if (hasVerifiedPen && allMatched) {
        nextApaarIdStatus = "PENDING_UDISE";
      } else {
        nextApaarIdStatus = "CONSENT_PENDING";
      }
    }

    await tx
      .update(students)
      .set({
        apaarConsentStatus: nextApaarConsentStatus,
        apaarConsentDate: consentDt,
        apaarIdStatus: nextApaarIdStatus as any,
        ...(isConsent
          ? {}
          : {
              apaarNotes:
                "MoE Annexure-1 Option B refused — non-discrimination enforced",
            }),
        updatedAt: now,
      })
      .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

    await tx.insert(consentRecords).values({
      schoolId,
      studentId: stu.id,
      parentUserId: stu.primaryParentUserId || actor.userId,
      purposeId: "apaar_identity",
      privacyNoticeVersion: "MoE-Annexure-1-v1",
      granted: isConsent,
      method:
        actor.role === "PARENT" || actor.role === "STUDENT"
          ? "app"
          : input.signedDocumentS3Key
            ? "physical_scan"
            : "admin_attestation",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "ApaarConsentService",
      otpVerified: actor.role === "PARENT" || actor.role === "STUDENT",
      grantedAt: consentDt,
      ...(isConsent
        ? {}
        : {
            withdrawnAt: consentDt,
            withdrawalReason: "Option B refused on MoE Annexure-1 form",
            processingHaltedAt: consentDt,
          }),
    });

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: isConsent ? "CONSENT_GRANT" : "CONSENT_WITHDRAW",
      tableName: "apaar_consent_records",
      recordId: ledgerRow!.id,
      purposeId: "apaar_identity",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "ApaarConsentService",
      metadata: {
        studentId: stu.id,
        consentChoice: input.consentChoice,
        apaarConsentStatus: nextApaarConsentStatus,
        apaarIdStatus: nextApaarIdStatus,
        isSelfConsent,
        thirdPartyServicesOptIn: isConsent
          ? Boolean(input.thirdPartyServicesOptIn)
          : false,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: stu.id,
      eventType: "ApaarConsentRecordedEvent",
      payload: {
        studentId: stu.id,
        consentRecordId: ledgerRow!.id,
        consentChoice: input.consentChoice,
        apaarIdStatus: nextApaarIdStatus,
        recordedByUserId: actor.userId,
      },
      status: "PENDING",
    });

    return {
      success: true,
      recordId: ledgerRow!.id,
      studentId: stu.id,
      consentChoice: input.consentChoice,
      apaarConsentStatus: nextApaarConsentStatus,
      apaarIdStatus: nextApaarIdStatus,
    };
  });
}

export type EmailSenderFn = (
  opts: Parameters<typeof sendEmail>[0],
) => Promise<{ delivered: boolean }>;

export type WithdrawApaarConsentResult =
  | {
      success: true;
      recordId: string;
      studentId: string;
      apaarIdStatus: "WITHDRAWN";
      withdrawnAt: string;
      dpoNotifiedAt: string | null;
      dpoEmailUnconfigured: boolean;
    }
  | {
      success: false;
      errorCode:
        | "FORBIDDEN"
        | "REASON_REQUIRED"
        | "STUDENT_NOT_FOUND"
        | "ALREADY_WITHDRAWN";
      error: string;
    };

/**
 * Withdraws APAAR consent per MoE Annexure-1 / DPDP Sec 6 & 9.
 * Strictly requires PRINCIPAL sign-off (`principalVerifiedById = actor.userId`).
 * Guardrail: When `dpoContactEmail` is blank/unconfigured OR ends with `.internal`,
 * leaves `dpoNotifiedAt = null` and logs `DPO_EMAIL_UNCONFIGURED: true` in audit metadata.
 */
export async function withdrawApaarConsent(
  schoolId: string,
  input: { studentId: string; withdrawalReason: string },
  actor: IdentityActor,
  auditCtx?: IdentityAuditContext,
  emailSender: EmailSenderFn = sendEmail,
): Promise<WithdrawApaarConsentResult> {
  if (actor.role !== "PRINCIPAL") {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error:
        "Forbidden: Only the Principal may verify and sign off APAAR consent withdrawal.",
    };
  }

  const reason = (input.withdrawalReason || "").trim();
  if (reason.length < 5) {
    return {
      success: false,
      errorCode: "REASON_REQUIRED",
      error:
        "Withdrawal reason (minimum 5 characters) is required for DPDP / Principal sign-off.",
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
        academicYearId: true,
        admissionNumber: true,
        primaryParentUserId: true,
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

    const latest = await getLatestApaarConsentRecord(schoolId, stu.id, tx);
    if (
      latest?.consentChoice === "WITHDRAWN" ||
      stu.apaarIdStatus === "WITHDRAWN"
    ) {
      return {
        success: false,
        errorCode: "ALREADY_WITHDRAWN",
        error: "APAAR consent has already been withdrawn for this student.",
      };
    }

    const settings = await getSchoolIdentitySettings(schoolId, tx);
    const rawDpoEmail = settings.dpoContactEmail?.trim() || "";
    const isDpoConfigured =
      rawDpoEmail.length > 0 && !rawDpoEmail.toLowerCase().endsWith(".internal");

    const now = new Date();
    let dpoNotifiedAt: Date | null = null;
    let dpoEmailUnconfigured = !isDpoConfigured;

    if (isDpoConfigured) {
      try {
        const dispatch = await emailSender({
          to: rawDpoEmail,
          subject: `[DPDP Action] APAAR Consent Withdrawn — Admission #${stu.admissionNumber}`,
          text: `Principal sign-off recorded for APAAR consent withdrawal. Student ID: ${stu.id}, Admission #: ${stu.admissionNumber}. Reason: ${reason}.`,
          html: `<p>Principal sign-off recorded for APAAR consent withdrawal.</p><p><strong>Student ID:</strong> ${escapeHtml(stu.id)}</p><p><strong>Admission #:</strong> ${escapeHtml(stu.admissionNumber)}</p><p><strong>Reason:</strong> ${escapeHtml(reason)}</p><p>Automated SDMS / DigiLocker API sync has been halted per DPDP Act 2023.</p>`,
        });
        if (dispatch.delivered) {
          dpoNotifiedAt = now;
        } else {
          dpoEmailUnconfigured = true;
        }
      } catch {
        dpoNotifiedAt = null;
        dpoEmailUnconfigured = true;
      }
    }

    const [ledgerRow] = await tx
      .insert(apaarConsentRecords)
      .values({
        schoolId,
        studentId: stu.id,
        academicYearId: stu.academicYearId,
        consentChoice: "WITHDRAWN",
        thirdPartyServicesOptIn: false,
        isSelfConsent: latest?.isSelfConsent ?? false,
        consentingGuardianName:
          latest?.consentingGuardianName || "Parent / Guardian",
        guardianRelationship: latest?.guardianRelationship || "LEGAL_GUARDIAN",
        guardianIdType: latest?.guardianIdType || "OTHER",
        guardianIdLast4: latest?.guardianIdLast4 ?? null,
        bilingualLanguageCode: latest?.bilingualLanguageCode || "hi",
        signedAt: now.toISOString().slice(0, 10),
        signedPlace: latest?.signedPlace ?? null,
        signedDocumentS3Key: latest?.signedDocumentS3Key ?? null,
        recordedByUserId: actor.userId,
        principalVerifiedById: actor.userId,
        withdrawnAt: now,
        withdrawalReason: reason,
        dpoNotifiedAt,
        updatedAt: now,
      })
      .returning({ id: apaarConsentRecords.id });

    await tx
      .update(students)
      .set({
        apaarConsentStatus: "OPTED_OUT",
        apaarConsentDate: now,
        apaarIdStatus: "WITHDRAWN",
        apaarNotes: `[WITHDRAWN by Principal] ${reason}`,
        updatedAt: now,
      })
      .where(and(eq(students.id, stu.id), eq(students.schoolId, schoolId)));

    await tx.insert(consentRecords).values({
      schoolId,
      studentId: stu.id,
      parentUserId: stu.primaryParentUserId || actor.userId,
      purposeId: "apaar_identity",
      privacyNoticeVersion: "MoE-Annexure-1-v1",
      granted: false,
      method: "admin_attestation",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "ApaarConsentService",
      otpVerified: true,
      grantedAt: latest ? new Date(`${latest.signedAt}T00:00:00Z`) : now,
      withdrawnAt: now,
      withdrawalReason: reason,
      processingHaltedAt: now,
    });

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "principal@schoolmitra.internal",
      userRole: actor.role,
      action: "CONSENT_WITHDRAW",
      tableName: "apaar_consent_records",
      recordId: ledgerRow!.id,
      purposeId: "apaar_identity",
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "ApaarConsentService",
      metadata: {
        studentId: stu.id,
        consentChoice: "WITHDRAWN",
        principalVerifiedById: actor.userId,
        withdrawalReason: reason,
        dpoNotifiedAt: dpoNotifiedAt ? dpoNotifiedAt.toISOString() : null,
        ...(dpoEmailUnconfigured ? { DPO_EMAIL_UNCONFIGURED: true } : {}),
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: stu.id,
      eventType: "ApaarConsentWithdrawnEvent",
      payload: {
        studentId: stu.id,
        consentRecordId: ledgerRow!.id,
        principalVerifiedById: actor.userId,
        dpoNotifiedAt: dpoNotifiedAt ? dpoNotifiedAt.toISOString() : null,
        dpoEmailUnconfigured,
      },
      status: "PENDING",
    });

    return {
      success: true,
      recordId: ledgerRow!.id,
      studentId: stu.id,
      apaarIdStatus: "WITHDRAWN",
      withdrawnAt: now.toISOString(),
      dpoNotifiedAt: dpoNotifiedAt ? dpoNotifiedAt.toISOString() : null,
      dpoEmailUnconfigured,
    };
  });
}

export async function buildAnnexure1FormHtml(
  schoolId: string,
  studentId: string,
  language: "en" | "hi" | "both" = "both",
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
          id: true,
          admissionNumber: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          dateOfBirth: true,
          penNumber: true,
        },
      }),
    ]);

    if (!school || !stu) return null;

    const firstName = (decryptData(stu.firstNameEncrypted) || "").trim();
    const rawLast = (decryptData(stu.lastNameEncrypted) || "").trim();
    const fullName = `${firstName}${rawLast && rawLast !== "." ? ` ${rawLast}` : ""}`.trim();
    const dob = stu.dateOfBirth
      ? new Date(stu.dateOfBirth).toISOString().slice(0, 10)
      : "—";

    const showEn = language === "en" || language === "both";
    const showHi = language === "hi" || language === "both";

    return `<!DOCTYPE html>
<html lang="${language === "hi" ? "hi" : "en"}">
<head>
  <meta charset="utf-8" />
  <title>MoE Annexure-1 APAAR Consent Form</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #111827; max-width: 780px; margin: 24px auto; padding: 20px; border: 1px solid #cbd5e1; }
    h1 { font-size: 18px; margin: 0 0 6px; color: #0f172a; }
    h2 { font-size: 14px; margin: 14px 0 6px; color: #1e293b; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
    .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; font-size: 13px; background: #f8fafc; padding: 12px; border-radius: 6px; margin-bottom: 14px; }
    .box { border: 1px solid #cbd5e1; padding: 12px; border-radius: 6px; margin-bottom: 10px; font-size: 13px; }
    .note { font-size: 12px; color: #334155; background: #eff6ff; padding: 10px; border-radius: 6px; }
    .sign { display: flex; justify-content: space-between; margin-top: 28px; font-size: 13px; }
  </style>
</head>
<body>
  <h1>${showEn ? "MoE Annexure-1: Verifiable Parental Consent Form for APAAR ID" : ""}${showEn && showHi ? " / " : ""}${showHi ? "शिक्षा मंत्रालय अनुबंध-1: APAAR पहचान पत्र हेतु अभिभावक सहमति प्रपत्र" : ""}</h1>
  <div class="meta">
    <div><strong>School / विद्यालय:</strong> ${escapeHtml(school.name)}</div>
    <div><strong>UDISE+ Code:</strong> ${escapeHtml(school.udiseCode || "Not configured")}</div>
    <div><strong>Student / विद्यार्थी:</strong> ${escapeHtml(fullName)}</div>
    <div><strong>Admission # / प्रवेश संख्या:</strong> ${escapeHtml(stu.admissionNumber)}</div>
    <div><strong>Date of Birth / जन्म तिथि:</strong> ${escapeHtml(dob)}</div>
    <div><strong>UDISE+ PEN:</strong> ${escapeHtml(stu.penNumber || "Pending SDMS")}</div>
  </div>
  ${showEn ? `<div class="box"><strong>[ ] OPTION A — CONSENT GRANTED:</strong> I voluntarily give my informed consent to create/link my child's 12-digit APAAR ID via UDISE+ SDMS using verified demographic details (Name, DOB, Gender, Masked Aadhaar last 4 / Govt ID).<br/><small>[ ] Optional: Opt in to DigiLocker / Academic Bank of Credits third-party academic services.</small></div>` : ""}
  ${showHi ? `<div class="box"><strong>[ ] विकल्प A — सहमति प्रदान:</strong> मैं स्वेच्छा से अपने बच्चे का 12-अंकीय APAAR पहचान पत्र UDISE+ SDMS के माध्यम से बनाने हेतु सहमति देता/देती हूँ।<br/><small>[ ] वैकल्पिक: DigiLocker / Academic Bank of Credits सेवाओं हेतु सहमति।</small></div>` : ""}
  ${showEn ? `<div class="box"><strong>[ ] OPTION B — CONSENT REFUSED:</strong> I choose not to enroll my child for APAAR ID at this time. I understand my child's admission, attendance, exams, promotion, and fee concessions remain completely unaffected.</div>` : ""}
  ${showHi ? `<div class="box"><strong>[ ] विकल्प B — सहमति अस्वीकार:</strong> मैं अभी अपने बच्चे का APAAR पहचान पत्र नहीं बनवाना चाहता/चाहती हूँ। मुझे ज्ञात है कि इससे प्रवेश, परीक्षा या छात्रवृत्ति पर कोई प्रतिकूल प्रभाव नहीं पड़ेगा।</div>` : ""}
  <div class="note">DPDP Act 2023 Section 9: Consent may be withdrawn anytime through the School Principal without academic or financial penalty. / सहमति किसी भी समय प्रधानाचार्य के माध्यम से वापस ली जा सकती है।</div>
  <div class="sign">
    <div>Guardian Name & ID (Last 4): _______________________</div>
    <div>Signature & Date: _______________________</div>
  </div>
</body>
</html>`;
  });
}

export const ApaarConsentService = {
  calculateAgeYears,
  getLatestApaarConsentRecord,
  recordApaarConsent,
  withdrawApaarConsent,
  buildAnnexure1FormHtml,
};
