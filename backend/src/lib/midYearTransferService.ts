import { withTenant } from "./tenant";
import { decryptData } from "./encryption";
import {
  admissionApplications,
  admissionDocuments,
  auditLogs,
  domainEvents,
  notices,
  schools,
  type PreviousTcVerificationMethod,
  type SdmsDropboxStatus,
} from "@schoolmitra/database";
import { and, eq } from "drizzle-orm";
import { verifyTransferCertificateSchema } from "@schoolmitra/validators";

/**
 * Normalizes a Date or date-string to pure UTC YYYY-MM-DD for inclusive comparisons.
 */
export function normalizeEffectiveDateOnly(
  value: string | Date | null | undefined,
): string | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : value.toISOString().slice(0, 10);
  }
  const str = String(value).trim();
  if (!str) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime())
    ? null
    : parsed.toISOString().slice(0, 10);
}

/**
 * Returns true if a student is effective on targetDate (inclusive).
 * Students with null effectiveFromDate are treated as effective from start of term.
 * Mid-year joiners with effectiveFromDate > targetDate are excluded from attendance and exams before joining.
 */
export function isStudentEffectiveOnDate(
  effectiveFromDate: string | Date | null | undefined,
  targetDate: string | Date | null | undefined,
): boolean {
  const effectiveIso = normalizeEffectiveDateOnly(effectiveFromDate);
  if (!effectiveIso) return true;
  const targetIso = normalizeEffectiveDateOnly(targetDate);
  if (!targetIso) return true;
  return effectiveIso <= targetIso;
}

export function buildSdmsReleaseNoticeContent(params: {
  receivingSchoolName: string;
  receivingSchoolUdise?: string | null;
  applicationNumber: string;
  studentName: string;
  knownPenNumber?: string | null;
  previousSchoolName?: string | null;
  previousSchoolUdiseCode?: string | null;
  previousSchoolTcNumber?: string | null;
  joiningDate?: string | null;
}): string {
  const penDisplay = params.knownPenNumber || "Pending PEN lookup";
  const prevSchoolDisplay = params.previousSchoolName || "Previous School";
  const prevUdiseDisplay = params.previousSchoolUdiseCode
    ? ` (UDISE ${params.previousSchoolUdiseCode})`
    : "";
  const recvUdiseDisplay = params.receivingSchoolUdise
    ? ` (UDISE ${params.receivingSchoolUdise})`
    : "";

  return [
    `UDISE+ SDMS DROPBOX RELEASE REQUEST — ${params.applicationNumber}`,
    `Receiving School: ${params.receivingSchoolName}${recvUdiseDisplay}`,
    `Previous School: ${prevSchoolDisplay}${prevUdiseDisplay}`,
    `Student: ${params.studentName}`,
    `UDISE+ PEN: ${penDisplay}`,
    `TC Number: ${params.previousSchoolTcNumber || "Attached"} | Joining Date: ${params.joiningDate || "N/A"}`,
    `Action Required: Previous school must mark student as "Left School with TC" in UDISE+ SDMS so PEN ${penDisplay} appears in the SDMS Import/Dropbox queue for Same-State or Outside-State import. Until released, Principal Override or Block MIS Escalation is required to proceed.`,
  ].join("\n");
}

const TC_VERIFY_ALLOWED_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
]);
const OVERRIDE_ALLOWED_ROLES = new Set(["SUPER_ADMIN", "PRINCIPAL"]);

export type VerifyTcResult =
  | {
      success: true;
      applicationId: string;
      tcVerifiedAt: string | null;
      previousTcVerificationMethod: PreviousTcVerificationMethod;
      sdmsDropboxStatus: SdmsDropboxStatus;
      releaseNoticeId?: string | undefined;
    }
  | {
      success: false;
      errorCode:
        | "FORBIDDEN"
        | "VALIDATION_ERROR"
        | "NOT_FOUND"
        | "NOT_MID_YEAR_APPLICATION"
        | "PORTAL_VERIFICATION_DETAILS_REQUIRED"
        | "PRINCIPAL_OVERRIDE_REQUIRED"
        | "ALREADY_ENROLLED_REVERSAL_FORBIDDEN";
      error: string;
    };

export async function verifyApplicationTransferCertificate(
  schoolId: string,
  rawInput: unknown,
  actor: { userId: string; email: string; role: string },
  auditCtx?: { ipAddress?: string | undefined; userAgent?: string | undefined },
): Promise<VerifyTcResult> {
  if (!TC_VERIFY_ALLOWED_ROLES.has(actor.role)) {
    return {
      success: false,
      errorCode: "FORBIDDEN",
      error:
        "Forbidden: Only School Admin or Principal may verify transfer certificates.",
    };
  }

  const parsed = verifyTransferCertificateSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      errorCode: "VALIDATION_ERROR",
      error:
        parsed.error.issues[0]?.message ||
        "Invalid transfer certificate verification input.",
    };
  }

  const input = parsed.data;
  const cleanIp =
    auditCtx?.ipAddress &&
    auditCtx.ipAddress !== "127.0.0.1" &&
    auditCtx.ipAddress !== "::1"
      ? auditCtx.ipAddress
      : "0.0.0.0";
  const userAgent = auditCtx?.userAgent || "MidYearTcVerification";

  return withTenant(schoolId, async (tx) => {
    const application = await tx.query.admissionApplications.findFirst({
      where: and(
        eq(admissionApplications.id, input.applicationId),
        eq(admissionApplications.schoolId, schoolId),
      ),
    });

    if (!application) {
      return {
        success: false,
        errorCode: "NOT_FOUND",
        error: "Admission application not found in this school.",
      };
    }

    if (!application.isMidYear) {
      return {
        success: false,
        errorCode: "NOT_MID_YEAR_APPLICATION",
        error:
          "Transfer certificate verification applies only to mid-year transfer applications.",
      };
    }

    // TC Reversal Guard (WP5 Locked Adjustment 5):
    // Reject reversal once applicant is already enrolled.
    if (
      input.action === "REQUEST_CORRECTION" &&
      (application.status === "ENROLLED" || Boolean(application.enrolledStudentId))
    ) {
      return {
        success: false,
        errorCode: "ALREADY_ENROLLED_REVERSAL_FORBIDDEN",
        error:
          "Cannot reverse or unverify a Transfer Certificate after the student is already ENROLLED.",
      };
    }

    const now = new Date();
    const resolvedPortalUrl =
      input.previousTcPortalUrl !== undefined
        ? input.previousTcPortalUrl?.trim() || null
        : application.previousTcPortalUrl ?? null;

    let nextMethod: PreviousTcVerificationMethod =
      application.previousTcVerificationMethod;
    let nextVerifiedAt: Date | null = application.tcVerifiedAt;
    let nextVerifiedById: string | null = application.tcVerifiedById;
    let nextDropboxStatus: SdmsDropboxStatus =
      input.sdmsDropboxStatus ?? application.sdmsDropboxStatus;

    if (input.action === "VERIFY") {
      const requestedMethod: PreviousTcVerificationMethod =
        input.previousTcVerificationMethod || "SCHOOL_WEBSITE_PORTAL";
      if (requestedMethod === "UNVERIFIED") {
        return {
          success: false,
          errorCode: "PORTAL_VERIFICATION_DETAILS_REQUIRED",
          error:
            "Select SCHOOL_WEBSITE_PORTAL, QR_VERIFIED, BOARD_COUNTERSIGNED, or MANUAL_OVERRIDE to verify TC.",
        };
      }
      if (
        (requestedMethod === "SCHOOL_WEBSITE_PORTAL" ||
          requestedMethod === "QR_VERIFIED") &&
        !resolvedPortalUrl
      ) {
        return {
          success: false,
          errorCode: "PORTAL_VERIFICATION_DETAILS_REQUIRED",
          error:
            "Enter the previous school official TC portal or QR verification URL to complete online authenticity check.",
        };
      }
      if (
        requestedMethod === "MANUAL_OVERRIDE" &&
        !OVERRIDE_ALLOWED_ROLES.has(actor.role)
      ) {
        return {
          success: false,
          errorCode: "PRINCIPAL_OVERRIDE_REQUIRED",
          error:
            "Manual TC override requires Principal authorization and an audit reason.",
        };
      }
      if (
        requestedMethod === "MANUAL_OVERRIDE" &&
        !(input.reason && input.reason.trim().length >= 5)
      ) {
        return {
          success: false,
          errorCode: "VALIDATION_ERROR",
          error: "Manual TC override requires a brief audit reason (min 5 chars).",
        };
      }

      nextMethod = requestedMethod;
      nextVerifiedAt = now;
      nextVerifiedById = actor.userId;

      await tx
        .update(admissionDocuments)
        .set({
          isVerified: true,
          verifiedById: actor.userId,
          verifiedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(admissionDocuments.applicationId, application.id),
            eq(admissionDocuments.schoolId, schoolId),
            eq(admissionDocuments.documentType, "PREVIOUS_TC"),
          ),
        );
    } else if (input.action === "REQUEST_CORRECTION") {
      nextMethod = "UNVERIFIED";
      nextVerifiedAt = null;
      nextVerifiedById = null;

      await tx
        .update(admissionDocuments)
        .set({
          isVerified: false,
          verifiedById: null,
          verifiedAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(admissionDocuments.applicationId, application.id),
            eq(admissionDocuments.schoolId, schoolId),
            eq(admissionDocuments.documentType, "PREVIOUS_TC"),
          ),
        );
    }

    // Notice RTE Act 2009 Sec 5: pendingDuesAtPreviousSchool is strictly preserved for audit,
    // NEVER blocks VERIFY or SDMS update.
    await tx
      .update(admissionApplications)
      .set({
        previousTcVerificationMethod: nextMethod,
        previousTcPortalUrl: resolvedPortalUrl,
        tcVerifiedAt: nextVerifiedAt,
        tcVerifiedById: nextVerifiedById,
        sdmsDropboxStatus: nextDropboxStatus,
        updatedAt: now,
      })
      .where(
        and(
          eq(admissionApplications.id, application.id),
          eq(admissionApplications.schoolId, schoolId),
        ),
      );

    let releaseNoticeId: string | undefined;
    if (
      nextDropboxStatus === "PENDING_PREVIOUS_SCHOOL_RELEASE" &&
      (input.sdmsDropboxStatus === "PENDING_PREVIOUS_SCHOOL_RELEASE" ||
        input.action === "VERIFY")
    ) {
      const schoolRow = await tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
        columns: { name: true, udiseCode: true },
      });
      const applicantName =
        decryptData(application.applicantNameEncrypted) || "Mid-Year Applicant";
      const noticeBody = buildSdmsReleaseNoticeContent({
        receivingSchoolName: schoolRow?.name || "Receiving School",
        receivingSchoolUdise: schoolRow?.udiseCode ?? null,
        applicationNumber: application.applicationNumber,
        studentName: applicantName,
        knownPenNumber: application.knownPenNumber,
        previousSchoolName:
          application.previousSchoolName || application.previousSchool,
        previousSchoolUdiseCode: application.previousSchoolUdiseCode,
        previousSchoolTcNumber: application.previousSchoolTcNumber,
        joiningDate: application.joiningDate
          ? String(application.joiningDate)
          : null,
      });

      const [noticeRow] = await tx
        .insert(notices)
        .values({
          schoolId,
          title: `SDMS PEN Release Request — ${application.applicationNumber}`,
          content: noticeBody,
          audienceType: "STAFF",
          audienceFilter: {
            applicationId: application.id,
            category: "SDMS_RELEASE_REQUEST",
          },
          isPublished: true,
          publishedAt: now,
          createdById: actor.userId,
        })
        .returning({ id: notices.id });
      releaseNoticeId = noticeRow?.id;
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "admin@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "admission_applications",
      recordId: application.id,
      purposeId: "mid_year_tc_verification",
      ipAddress: cleanIp,
      userAgent,
      metadata: {
        event:
          input.action === "VERIFY"
            ? "TC_VERIFIED"
            : input.action === "REQUEST_CORRECTION"
              ? "TC_CORRECTION_REQUESTED"
              : "SDMS_DROPBOX_UPDATED",
        applicationNumber: application.applicationNumber,
        previousTcVerificationMethod: nextMethod,
        previousTcPortalUrl: resolvedPortalUrl,
        sdmsDropboxStatus: nextDropboxStatus,
        reason: input.reason?.trim() || null,
        pendingDuesAtPreviousSchoolAuditOnly:
          application.pendingDuesAtPreviousSchool ?? null,
        releaseNoticeId: releaseNoticeId ?? null,
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: application.id,
      eventType:
        input.action === "VERIFY"
          ? "MidYearTcVerifiedEvent"
          : input.action === "REQUEST_CORRECTION"
            ? "MidYearTcCorrectionRequestedEvent"
            : "MidYearSdmsDropboxUpdatedEvent",
      payload: {
        applicationId: application.id,
        applicationNumber: application.applicationNumber,
        previousTcVerificationMethod: nextMethod,
        sdmsDropboxStatus: nextDropboxStatus,
        verifiedAt: nextVerifiedAt ? nextVerifiedAt.toISOString() : null,
      },
      status: "PENDING",
    });

    return {
      success: true,
      applicationId: application.id,
      tcVerifiedAt: nextVerifiedAt ? nextVerifiedAt.toISOString() : null,
      previousTcVerificationMethod: nextMethod,
      sdmsDropboxStatus: nextDropboxStatus,
      ...(releaseNoticeId ? { releaseNoticeId } : {}),
    };
  });
}
