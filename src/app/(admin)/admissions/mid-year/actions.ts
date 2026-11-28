"use server";

import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { withTenant } from "@/db";
import {
  academicYears,
  admissionApplications,
  admissionDocuments,
  admissionWorkflowSteps,
  auditLogs,
  notices,
} from "@/db/schema";
import {
  createMidYearApplicationSchema,
  getPreviousGradeLevel,
  normalizeEffectiveDateOnly,
} from "@schoolmitra/validators";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getClientRequestContext } from "@/lib/requestContext";
import { encryptData } from "@/lib/encryption";
import {
  previewMidYearFeeProration,
  type MidYearFeeProrationPreviewResult,
} from "@/lib/feeAssignmentEngine";
import { generateMidYearApplicationNumber } from "@/lib/sequenceGenerator";
import { buildSdmsReleaseNoticeContent } from "@/lib/midYearTransferService";

export interface PreviewMidYearFeeProrationInput {
  academicYearId?: string | undefined;
  classId: string;
  joiningDate: string;
  optInTransport?: boolean | undefined;
  optInHostel?: boolean | undefined;
  isRteApplicant?: boolean | undefined;
  hasSiblingInSchool?: boolean | undefined;
}

export async function previewMidYearFeeProrationAction(
  input: PreviewMidYearFeeProrationInput,
): Promise<
  | { success: true; preview: MidYearFeeProrationPreviewResult }
  | { success: false; message: string }
> {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const access = assertRouteAccess(ctx.role, "/admissions/mid-year/new", {
      id: ctx.userId,
      email: ctx.email,
    });
    if (!access.allowed) {
      return { success: false, message: "Unauthorized" };
    }
    const school = await requireSchool(ctx);
    const joiningIso = normalizeEffectiveDateOnly(input.joiningDate);
    if (!input.classId || !joiningIso) {
      return {
        success: false,
        message: "Select target class and valid joining date to preview prorated fees.",
      };
    }

    const preview = await previewMidYearFeeProration(school.id, {
      academicYearId: input.academicYearId,
      classId: input.classId,
      joiningDate: joiningIso,
      optInTransport: Boolean(input.optInTransport),
      optInHostel: Boolean(input.optInHostel),
      isRteApplicant: Boolean(input.isRteApplicant),
      hasSiblingInSchool: Boolean(input.hasSiblingInSchool),
    });

    if (!preview) {
      return {
        success: false,
        message: "No active academic year found to compute proration preview.",
      };
    }

    return { success: true, preview };
  } catch (err) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(
      `[previewMidYearFeeProrationAction] traceId=${traceId}`,
      err,
    );
    return {
      success: false,
      message: `Unable to preview mid-year fee proration (ref: ${traceId}).`,
    };
  }
}

export interface UploadedDocumentRef {
  key: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes?: number;
}

export async function submitMidYearApplicationAction(
  formData: Record<string, unknown>,
  consentData: Record<string, unknown> = {},
  documentKeys: Record<string, UploadedDocumentRef | string | null | undefined> = {},
): Promise<
  | {
      success: true;
      applicationId: string;
      applicationNumber: string;
      sdmsDropboxStatus: string;
      previousTcVerificationMethod: string;
      releaseNoticeId: string | null;
    }
  | { success: false; message: string }
> {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const access = assertRouteAccess(ctx.role, "/admissions/mid-year/new", {
      id: ctx.userId,
      email: ctx.email,
    });
    if (!access.allowed) {
      return { success: false, message: "Unauthorized" };
    }

    const school = await requireSchool(ctx);
    const reqCtx = getClientRequestContext();

    const activeYear = await withTenant(school.id, (tx) =>
      tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, school.id),
          eq(academicYears.isActive, true),
        ),
      }),
    );

    if (!activeYear) {
      return {
        success: false,
        message: "Missing active academic year configuration.",
      };
    }

    const rawPayload = {
      ...formData,
      isMidYear: true as const,
      isTransferStudent: true,
      schoolId: school.id,
      academicYearId:
        typeof formData.academicYearId === "string" && formData.academicYearId
          ? formData.academicYearId
          : activeYear.id,
      consentPreferences: consentData,
    };

    const parsed = createMidYearApplicationSchema.parse(rawPayload);

    const joiningIso = normalizeEffectiveDateOnly(parsed.joiningDate);
    const startIso = normalizeEffectiveDateOnly(activeYear.startDate);
    const endIso = normalizeEffectiveDateOnly(activeYear.endDate);
    if (!joiningIso || (startIso && joiningIso < startIso) || (endIso && joiningIso > endIso)) {
      return {
        success: false,
        message: `Joining date must fall within the active academic year (${startIso || ""} to ${endIso || ""}).`,
      };
    }

    // Security hygiene: only Principal / Super Admin may record MANUAL_OVERRIDE directly;
    // portal/QR methods without a portal URL remain UNVERIFIED until TC Verification Console check.
    const canManualOverride =
      ctx.role === "PRINCIPAL" || ctx.role === "SUPER_ADMIN";
    let initialVerificationMethod = parsed.previousTcVerificationMethod ?? "UNVERIFIED";
    if (
      initialVerificationMethod === "MANUAL_OVERRIDE" &&
      !canManualOverride
    ) {
      initialVerificationMethod = "UNVERIFIED";
    }
    if (
      (initialVerificationMethod === "SCHOOL_WEBSITE_PORTAL" ||
        initialVerificationMethod === "QR_VERIFIED") &&
      !parsed.previousTcPortalUrl?.trim()
    ) {
      initialVerificationMethod = "UNVERIFIED";
    }

    const tcVerifiedNow =
      initialVerificationMethod !== "UNVERIFIED" ? new Date() : null;

    const resolvedLastClass =
      parsed.lastClassCompleted !== undefined
        ? parsed.lastClassCompleted
        : getPreviousGradeLevel(parsed.gradeAppliedFor);

    const yearInt = new Date().getFullYear();

    const result = await withTenant(school.id, async (tx) => {
      const appNumber = await generateMidYearApplicationNumber(
        school.id,
        { year: yearInt },
        tx,
      );

      const applicantNameStr = parsed.applicantName.trim();
      const consentBooleans: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(consentData || {})) {
        if (typeof v === "boolean") {
          consentBooleans[k] = v;
        }
      }
      consentBooleans.apaarConsentGranted =
        parsed.initialApaarConsentChoice === "OPTION_A_CONSENT";

      const [created] = await tx
        .insert(admissionApplications)
        .values({
          schoolId: school.id,
          academicYearId: parsed.academicYearId,
          applicationNumber: appNumber,
          applicantNameEncrypted: encryptData(applicantNameStr),
          dateOfBirth: new Date(parsed.dateOfBirth),
          gender: parsed.gender,
          bloodGroup: parsed.bloodGroup ?? null,
          category: parsed.category,
          gradeAppliedFor: parsed.gradeAppliedFor,
          preferredClassId: parsed.preferredClassId ?? null,
          preferredSectionId: parsed.preferredSectionId ?? null,
          aadhaarNumberEncrypted:
            typeof formData.aadhaarNumber === "string" &&
            formData.aadhaarNumber.trim()
              ? encryptData(formData.aadhaarNumber.trim())
              : null,
          previousSchool: parsed.previousSchoolName,
          fatherNameEncrypted: encryptData(parsed.fatherName),
          motherNameEncrypted: encryptData(parsed.motherName),
          guardianNameEncrypted: parsed.guardianName
            ? encryptData(parsed.guardianName)
            : null,
          primaryContactMobileEncrypted: encryptData(parsed.primaryContactMobile),
          primaryContactEmailEncrypted: encryptData(parsed.primaryContactEmail),
          addressEncrypted: encryptData(parsed.address),
          pincode: parsed.pincode,
          state: parsed.state ?? null,
          district: parsed.district ?? null,
          motherTongue: parsed.motherTongue ?? null,
          isRteApplicant: parsed.isRteApplicant,
          isTransferStudent: true,
          isMidYear: true,
          joiningDate: joiningIso,
          lastClassCompleted: resolvedLastClass,
          previousSchoolName: parsed.previousSchoolName,
          previousSchoolUdiseCode: parsed.previousSchoolUdiseCode ?? null,
          previousSchoolTcNumber: parsed.previousSchoolTcNumber,
          previousSchoolBoard: parsed.previousSchoolBoard ?? null,
          previousTcPortalUrl: parsed.previousTcPortalUrl?.trim() || null,
          previousTcVerificationMethod: initialVerificationMethod,
          previousSchoolWorkingDays: parsed.previousSchoolWorkingDays,
          previousSchoolDaysPresent: parsed.previousSchoolDaysPresent,
          previousMarksPercentage:
            parsed.previousMarksPercentage != null
              ? parsed.previousMarksPercentage.toFixed(2)
              : null,
          pendingDuesAtPreviousSchool:
            parsed.pendingDuesAtPreviousSchool != null
              ? parsed.pendingDuesAtPreviousSchool.toFixed(2)
              : null,
          tcVerifiedAt: tcVerifiedNow,
          tcVerifiedById: tcVerifiedNow ? ctx.userId : null,
          sdmsDropboxStatus: parsed.sdmsDropboxStatus,
          knownPenNumber: parsed.knownPenNumber ?? null,
          knownApaarId: parsed.knownApaarId ?? null,
          initialApaarConsentChoice: parsed.initialApaarConsentChoice,
          udiseSocialCategory: parsed.udiseSocialCategory ?? parsed.category,
          isCwsn: parsed.isCwsn,
          cwsnImpairmentCode: parsed.isCwsn
            ? (parsed.cwsnImpairmentCode ?? null)
            : null,
          optInTransport: parsed.optInTransport,
          optInHostel: parsed.optInHostel,
          hasSiblingInSchool: parsed.hasSiblingInSchool,
          siblingStudentId: parsed.siblingStudentId ?? null,
          consentRecordedAt: new Date(),
          consentPreferences: consentBooleans,
        })
        .returning({
          id: admissionApplications.id,
          applicationNumber: admissionApplications.applicationNumber,
        });

      if (!created) {
        throw new Error("Failed to insert mid-year application row");
      }

      await tx.insert(admissionWorkflowSteps).values({
        applicationId: created.id,
        schoolId: school.id,
        stepNumber: 1,
        stepName: "MID_YEAR_APPLICATION_SUBMITTED",
        status: "COMPLETED",
        completedAt: new Date(),
        completedById: ctx.userId,
        notes: `Mid-year transfer application ${created.applicationNumber} created for joining ${joiningIso}`,
      });

      const docSpecs: Array<{
        field: string;
        fallback: string;
        type: (typeof admissionDocuments.$inferInsert)["documentType"];
      }> = [
        {
          field: "previousTc",
          fallback: "previous_tc.pdf",
          type: "PREVIOUS_TC",
        },
        {
          field: "transferCertificate",
          fallback: "previous_tc.pdf",
          type: "PREVIOUS_TC",
        },
        {
          field: "previousReportCard",
          fallback: "previous_report_card.pdf",
          type: "PREVIOUS_REPORT_CARD",
        },
        {
          field: "apaarConsentForm",
          fallback: "apaar_annexure1_consent.pdf",
          type: "APAAR_CONSENT_FORM",
        },
        {
          field: "birthCertificate",
          fallback: "birth_certificate.pdf",
          type: "BIRTH_CERTIFICATE",
        },
        {
          field: "aadhaar",
          fallback: "aadhaar_masked.pdf",
          type: "AADHAAR_PHOTO_MASKED",
        },
        {
          field: "photo",
          fallback: "student_photo.jpg",
          type: "PASSPORT_PHOTO",
        },
      ];

      const seenDocTypes = new Set<string>();
      const docsToInsert: Array<typeof admissionDocuments.$inferInsert> = [];
      for (const spec of docSpecs) {
        if (seenDocTypes.has(spec.type)) continue;
        const val = documentKeys[spec.field];
        if (!val) continue;
        const key = typeof val === "string" ? val : val.key;
        if (!key) continue;
        seenDocTypes.add(spec.type);
        docsToInsert.push({
          applicationId: created.id,
          schoolId: school.id,
          documentType: spec.type,
          s3Key: key,
          originalFileName:
            typeof val === "string"
              ? spec.fallback
              : val.fileName || spec.fallback,
          mimeType:
            typeof val === "string"
              ? "application/octet-stream"
              : val.mimeType || "application/octet-stream",
        });
      }

      if (docsToInsert.length > 0) {
        await tx.insert(admissionDocuments).values(docsToInsert);
      }

      let releaseNoticeId: string | null = null;
      if (parsed.sdmsDropboxStatus === "PENDING_PREVIOUS_SCHOOL_RELEASE") {
        const content = buildSdmsReleaseNoticeContent({
          receivingSchoolName: school.name,
          receivingSchoolUdise: school.udiseCode ?? null,
          applicationNumber: created.applicationNumber,
          studentName: applicantNameStr,
          knownPenNumber: parsed.knownPenNumber ?? null,
          previousSchoolName: parsed.previousSchoolName,
          previousSchoolUdiseCode: parsed.previousSchoolUdiseCode ?? null,
          previousSchoolTcNumber: parsed.previousSchoolTcNumber,
          joiningDate: joiningIso,
        });
        const [notice] = await tx
          .insert(notices)
          .values({
            schoolId: school.id,
            title: `UDISE+ SDMS Dropbox Release Pending: ${created.applicationNumber}`,
            content,
            audienceType: "STAFF",
            isPublished: true,
            publishedAt: new Date(),
            createdById: ctx.userId,
          })
          .returning({ id: notices.id });
        releaseNoticeId = notice?.id ?? null;
      }

      await tx.insert(auditLogs).values({
        schoolId: school.id,
        userId: ctx.userId,
        userEmail: ctx.email,
        userRole: ctx.role,
        action: "WRITE",
        tableName: "admission_applications",
        recordId: created.id,
        purposeId: "admission_data",
        ipAddress: reqCtx.ipAddress || "0.0.0.0",
        userAgent: reqCtx.userAgent || "MidYearAdmissionsWizard",
        metadata: {
          isMidYear: true,
          applicationNumber: created.applicationNumber,
          joiningDate: joiningIso,
          previousSchoolName: parsed.previousSchoolName,
          previousSchoolUdiseCode: parsed.previousSchoolUdiseCode ?? null,
          previousSchoolTcNumber: parsed.previousSchoolTcNumber,
          sdmsDropboxStatus: parsed.sdmsDropboxStatus,
          previousTcVerificationMethod: initialVerificationMethod,
          rteSec5NonBlockingPendingDues:
            parsed.pendingDuesAtPreviousSchool ?? null,
          releaseNoticeId,
        },
      });

      return {
        id: created.id,
        applicationNumber: created.applicationNumber,
        releaseNoticeId,
      };
    });

    revalidatePath("/admissions");
    revalidatePath(`/admissions/${result.id}`);
    revalidatePath(`/admissions/${result.id}/tc-verification`);

    return {
      success: true,
      applicationId: result.id,
      applicationNumber: result.applicationNumber,
      sdmsDropboxStatus: parsed.sdmsDropboxStatus,
      previousTcVerificationMethod: initialVerificationMethod,
      releaseNoticeId: result.releaseNoticeId,
    };
  } catch (err: any) {
    if (err?.name === "ZodError") {
      const firstIssue = err.issues?.[0];
      return {
        success: false,
        message:
          firstIssue?.message ||
          "Please verify all required mid-year transfer fields.",
      };
    }
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[submitMidYearApplicationAction] traceId=${traceId}`, err);
    return {
      success: false,
      message: `Unable to submit mid-year transfer application (ref: ${traceId}).`,
    };
  }
}
