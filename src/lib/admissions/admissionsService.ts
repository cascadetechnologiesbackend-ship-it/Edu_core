import crypto from "node:crypto";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@schoolmitra/database";
import {
  academicYears,
  admissionApplications,
  admissionDocuments,
  admissionWorkflowSteps,
  auditLogs,
  classes,
  entranceAssessments,
  notices,
  privacyNotices,
  roles,
  schools,
  sections,
  userRoles,
  users,
} from "@schoolmitra/database/schema";
import { CONSENT_PURPOSES } from "../dpdp";
import {
  createAdmissionApplicationSchema,
  createMidYearApplicationSchema,
  getPreviousGradeLevel,
  normalizeEffectiveDateOnly,
  validateAdmissionTransition,
} from "@schoolmitra/validators";
import { withTenant } from "../tenant";
import { decryptData, encryptData } from "../encryption";
import { getClientRequestContext } from "../requestContext";
import { insertTenantAuditLogSafely } from "../auditLogger";
import { sendSMS } from "../sms";
import { sendParentWelcomeNotification } from "../notifications";
import { BUCKET_NAME, getSignedDownloadUrl } from "../s3";
import {
  generateApplicationNumber,
  generateMidYearApplicationNumber,
} from "../sequenceGenerator";
import { AdmissionsScreeningService } from "../admissionsScreeningService";
import { buildSdmsReleaseNoticeContent } from "../midYearTransferService";
import { StudentLifecycleEngine } from "../studentLifecycleEngine";
import { assertTransferSchoolUdiseDistinct } from "../students/complianceStateMachine";
import { computeMobileSearchHash } from "../auth/mobilePasswordResetService";

export interface AdmissionsActor {
  userId: string;
  email: string;
  role: string;
}

export interface EnrollApplicantOptions {
  classId?: string | undefined;
  sectionId?: string | undefined;
  joiningDate?: string | undefined;
  allowPrincipalDropboxOverride?: boolean | undefined;
}

export interface UploadedDocumentRef {
  key: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes?: number | undefined;
}

function maskAadhaarForDisplay(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 4) {
    return `XXXX-XXXX-${digits.slice(-4)}`;
  }
  return "XXXX-XXXX-••••";
}

export async function getAdmissionsDashboardData(
  schoolId: string,
  filter?: string,
) {
  const activeFilter =
    filter === "mid-year" || filter === "dropbox-pending" ? filter : "all";

  const whereClause =
    activeFilter === "mid-year"
      ? and(
          eq(admissionApplications.schoolId, schoolId),
          eq(admissionApplications.isMidYear, true),
        )
      : activeFilter === "dropbox-pending"
        ? and(
            eq(admissionApplications.schoolId, schoolId),
            eq(admissionApplications.isMidYear, true),
            eq(
              admissionApplications.sdmsDropboxStatus,
              "PENDING_PREVIOUS_SCHOOL_RELEASE",
            ),
          )
        : eq(admissionApplications.schoolId, schoolId);

  const { applications, statsResult } = await withTenant(
    schoolId,
    async (tx) => {
      const apps = await tx.query.admissionApplications.findMany({
        where: whereClause,
        orderBy: [desc(admissionApplications.createdAt)],
        limit: 50,
      });

      const [stats] = await tx
        .select({
          total: sql<number>`COUNT(*)::int`,
          rte: sql<number>`COUNT(*) FILTER (WHERE ${admissionApplications.isRteApplicant} = true)::int`,
          midYear: sql<number>`COUNT(*) FILTER (WHERE ${admissionApplications.isMidYear} = true)::int`,
          dropboxPending: sql<number>`COUNT(*) FILTER (WHERE ${admissionApplications.isMidYear} = true AND ${admissionApplications.sdmsDropboxStatus} = 'PENDING_PREVIOUS_SCHOOL_RELEASE')::int`,
        })
        .from(admissionApplications)
        .where(eq(admissionApplications.schoolId, schoolId));

      return { applications: apps, statsResult: stats };
    },
  );

  const totalApps = statsResult?.total ?? 0;
  const rteApps = statsResult?.rte ?? 0;
  const midYearApps = statsResult?.midYear ?? 0;
  const dropboxPendingApps = statsResult?.dropboxPending ?? 0;
  const rtePercentage =
    totalApps > 0 ? Math.round((rteApps / totalApps) * 100) : 0;

  return {
    activeFilter,
    stats: {
      totalApps,
      rteApps,
      midYearApps,
      dropboxPendingApps,
      rtePercentage,
    },
    applications: applications.map((app) => ({
      id: app.id,
      applicationNumber: app.applicationNumber,
      applicantName: decryptData(app.applicantNameEncrypted) || "Applicant",
      gradeAppliedFor: app.gradeAppliedFor,
      primaryContactMobile:
        decryptData(app.primaryContactMobileEncrypted) || "",
      createdAt: app.createdAt ? new Date(app.createdAt).toISOString() : null,
      status: app.status,
      isMidYear: Boolean(app.isMidYear),
      previousTcVerificationMethod: app.previousTcVerificationMethod,
    })),
  };
}

export async function getNewAdmissionWizardData(school: {
  id: string;
  name: string;
  udiseCode?: string | null;
}) {
  const [latestPrivacyNotice, activeYear, schoolClasses] = await Promise.all([
    db.query.privacyNotices.findFirst({
      orderBy: [desc(privacyNotices.publishedAt)],
    }),
    withTenant(school.id, (tx) =>
      tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, school.id),
          eq(academicYears.isActive, true),
        ),
      }),
    ),
    withTenant(school.id, (tx) =>
      tx.query.classes.findMany({
        where: and(
          eq(classes.schoolId, school.id),
          eq(classes.isActive, true),
          isNull(classes.deletedAt),
        ),
        orderBy: [asc(classes.sortOrder), asc(classes.displayName)],
      }),
    ),
  ]);

  const seenGrades = new Set<string>();
  const availableGrades: Array<{ grade: string; displayName: string }> = [];
  for (const c of schoolClasses) {
    if (seenGrades.has(c.gradeLevel)) continue;
    seenGrades.add(c.gradeLevel);
    availableGrades.push({
      grade: c.gradeLevel,
      displayName: c.displayName,
    });
  }

  const initialGrade = availableGrades[0]?.grade || "CLASS_1";
  const initialSeatSummary =
    await AdmissionsScreeningService.getIntakeGradeSectionsWithSeatCounts(
      school.id,
      initialGrade,
      activeYear?.id,
    );

  return {
    privacyNoticeVersion: latestPrivacyNotice?.version || "1.0",
    consentPurposes: CONSENT_PURPOSES,
    availableGrades,
    academicYearId: activeYear?.id,
    initialSeatSummary,
    schoolName: school.name,
    schoolUdiseCode: school.udiseCode ?? null,
  };
}

export async function getMidYearAdmissionWizardData(school: {
  id: string;
  name: string;
  udiseCode?: string | null;
}) {
  const { getSchoolIdentitySettings } = await import("../schoolIdentitySettings");
  const [latestPrivacyNotice, activeYear, schoolClasses, identitySettings] =
    await Promise.all([
      db.query.privacyNotices.findFirst({
        orderBy: [desc(privacyNotices.publishedAt)],
      }),
      withTenant(school.id, (tx) =>
        tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, school.id),
            eq(academicYears.isActive, true),
          ),
        }),
      ),
      withTenant(school.id, (tx) =>
        tx.query.classes.findMany({
          where: and(
            eq(classes.schoolId, school.id),
            eq(classes.isActive, true),
            isNull(classes.deletedAt),
          ),
          orderBy: [asc(classes.sortOrder), asc(classes.displayName)],
        }),
      ),
      getSchoolIdentitySettings(school.id),
    ]);

  const seenGrades = new Set<string>();
  const availableGrades: Array<{ grade: string; displayName: string }> = [];
  for (const c of schoolClasses) {
    if (seenGrades.has(c.gradeLevel)) continue;
    seenGrades.add(c.gradeLevel);
    availableGrades.push({
      grade: c.gradeLevel,
      displayName: c.displayName,
    });
  }

  const initialGrade = availableGrades[0]?.grade || "CLASS_2";
  const initialSeatSummary =
    await AdmissionsScreeningService.getIntakeGradeSectionsWithSeatCounts(
      school.id,
      initialGrade,
      activeYear?.id,
    );

  return {
    school: {
      id: school.id,
      name: school.name,
      udiseCode: school.udiseCode ?? null,
    },
    academicYear: activeYear
      ? {
          id: activeYear.id,
          label: activeYear.label,
          startDate: activeYear.startDate,
          endDate: activeYear.endDate,
        }
      : null,
    availableGrades,
    initialSeatSummary,
    privacyNoticeTitle:
      latestPrivacyNotice?.titleEn ||
      "DPDP Act 2023 Mid-Year Transfer & APAAR Consent Notice",
    privacyNoticeContent:
      latestPrivacyNotice?.contentEn ||
      "Student transfer records, previous TC, UDISE+ PEN, and APAAR consent preferences are processed strictly for statutory enrollment verification under RTE Act 2009 and DPDP Act 2023.",
    midYearRequiresTcVerification:
      identitySettings.midYearRequiresTcVerification,
  };
}

export async function dispatchConsentOtpService(mobile: string) {
  try {
    const otpBytes = globalThis.crypto.getRandomValues(new Uint32Array(1));
    const mockOtp = (100000 + (otpBytes[0]! % 900000)).toString();
    const sent = await sendSMS(
      `+91${mobile}`,
      `Your OTP for Admission DPDP consent is: ${mockOtp}. Valid for 5 mins.`,
    );
    if (!sent) {
      return {
        success: false,
        message:
          "Failed to dispatch SMS via gateway. Please check your SMS provider keys.",
      };
    }
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function verifyConsentOtpService(_mobile: string, otp: string) {
  if (otp.length !== 6) {
    return { success: false, message: "Invalid OTP" };
  }
  return { success: true };
}

export async function submitAdmissionWizardApplicationService(
  schoolId: string,
  actor: AdmissionsActor,
  formData: Record<string, any>,
  consentData: Record<string, any> = {},
  documentKeys: Record<string, any> = {},
) {
  try {
    const clientContext = getClientRequestContext();
    const defaultYear = await withTenant(schoolId, (tx) =>
      tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.isActive, true),
          eq(academicYears.schoolId, schoolId),
        ),
      }),
    );

    if (!defaultYear) {
      return {
        success: false as const,
        message: "System configuration error. Missing active academic year.",
      };
    }

    const payload = {
      ...formData,
      schoolId,
      academicYearId: formData.academicYearId || defaultYear.id,
      applicantName: formData.applicantName,
      dateOfBirth: formData.dateOfBirth,
      aadhaarNumber: formData.aadhaarNumber,
    };

    const parsed = createAdmissionApplicationSchema.parse(payload);

    if (parsed.isTransferStudent && (formData as any).previousSchoolUdiseCode) {
      const schoolRow = await withTenant(schoolId, (tx) =>
        tx.query.schools.findFirst({
          where: eq(schools.id, schoolId),
          columns: { udiseCode: true },
        }),
      );
      try {
        assertTransferSchoolUdiseDistinct({
          admissionType: "TRANSFER",
          previousSchoolUdiseCode: String((formData as any).previousSchoolUdiseCode),
          currentSchoolUdiseCode: schoolRow?.udiseCode ?? null,
        });
      } catch (e: any) {
        return {
          success: false as const,
          message: e?.message || "Invalid previous school UDISE code.",
        };
      }
    }

    const application = await withTenant(schoolId, async (tx) => {
      const admissionNum = await generateApplicationNumber(
        schoolId,
        undefined,
        tx,
      );

      const [created] = await tx
        .insert(admissionApplications)
        .values({
          schoolId,
          academicYearId: parsed.academicYearId,
          applicationNumber: admissionNum,
          applicantNameEncrypted: encryptData(parsed.applicantName),
          dateOfBirth: new Date(parsed.dateOfBirth),
          gender: parsed.gender,
          bloodGroup:
            (parsed.bloodGroup as any) || (formData.bloodGroup as any) || null,
          category: parsed.category,
          gradeAppliedFor: parsed.gradeAppliedFor,
          preferredClassId: parsed.preferredClassId ?? null,
          preferredSectionId: parsed.preferredSectionId ?? null,
          entranceScore:
            parsed.entranceScore != null ? String(parsed.entranceScore) : null,
          interviewScore:
            parsed.interviewScore != null ? String(parsed.interviewScore) : null,
          aadhaarNumberEncrypted: formData.aadhaarNumber
            ? encryptData(formData.aadhaarNumber)
            : null,
          previousSchool: parsed.previousSchool ?? null,
          fatherNameEncrypted: encryptData(parsed.fatherName),
          motherNameEncrypted: encryptData(parsed.motherName),
          guardianNameEncrypted: parsed.guardianName
            ? encryptData(parsed.guardianName)
            : null,
          primaryContactMobileEncrypted: encryptData(
            parsed.primaryContactMobile,
          ),
          primaryContactEmailEncrypted: encryptData(parsed.primaryContactEmail),
          addressEncrypted: encryptData(parsed.address),
          pincode: parsed.pincode,
          state: parsed.state || formData.state || null,
          district: parsed.district || formData.district || null,
          isRteApplicant: parsed.isRteApplicant,
          isTransferStudent: parsed.isTransferStudent ?? false,
          knownPenNumber: parsed.knownPenNumber ?? null,
          knownApaarId: parsed.knownApaarId ?? null,
          initialApaarConsentChoice:
            parsed.initialApaarConsentChoice ?? "UNDECIDED",
          udiseSocialCategory: parsed.udiseSocialCategory ?? parsed.category,
          motherTongue: parsed.motherTongue ?? null,
          isCwsn: Boolean(parsed.isCwsn),
          cwsnImpairmentCode: parsed.isCwsn
            ? (parsed.cwsnImpairmentCode ?? null)
            : null,
          optInTransport: parsed.optInTransport,
          optInHostel: parsed.optInHostel,
          hasSiblingInSchool: parsed.hasSiblingInSchool,
          siblingStudentId: parsed.siblingStudentId ?? null,
          consentRecordedAt: new Date(),
          consentPreferences: consentData || {},
        })
        .returning({
          id: admissionApplications.id,
          applicationNumber: admissionApplications.applicationNumber,
        });

      if (created) {
        await tx.insert(admissionWorkflowSteps).values({
          applicationId: created.id,
          schoolId,
          stepNumber: 1,
          stepName: "APPLICATION_SUBMITTED",
          status: "COMPLETED",
          completedAt: new Date(),
          completedById: actor.userId,
          notes: "Application submitted via intake wizard",
        });

        const parseDocInfo = (val: any, fallbackName: string) => {
          if (!val) return null;
          if (typeof val === "string") {
            return {
              key: val,
              fileName: fallbackName,
              mimeType: "application/octet-stream",
            };
          }
          return {
            key: val.key || "",
            fileName: val.fileName || fallbackName,
            mimeType:
              val.mimeType || val.fileType || "application/octet-stream",
          };
        };

        const documentsToInsert: Array<typeof admissionDocuments.$inferInsert> =
          [];
        const docSpecs: Array<{
          field: string;
          fallback: string;
          type: (typeof admissionDocuments.$inferInsert)["documentType"];
        }> = [
          {
            field: "birthCertificate",
            fallback: "birth_certificate.pdf",
            type: "BIRTH_CERTIFICATE",
          },
          {
            field: "aadhaar",
            fallback: "aadhaar_card.pdf",
            type: "AADHAAR_PHOTO_MASKED",
          },
          {
            field: "photo",
            fallback: "student_photo.jpg",
            type: "PASSPORT_PHOTO",
          },
          {
            field: "transferCertificate",
            fallback: "transfer_certificate.pdf",
            type: "PREVIOUS_TC",
          },
          {
            field: "apaarConsentForm",
            fallback: "apaar_annexure1_consent.pdf",
            type: "APAAR_CONSENT_FORM",
          },
        ];

        for (const spec of docSpecs) {
          const parsedDoc = parseDocInfo(
            documentKeys[spec.field],
            spec.fallback,
          );
          if (parsedDoc && parsedDoc.key) {
            documentsToInsert.push({
              applicationId: created.id,
              schoolId,
              documentType: spec.type,
              s3Key: parsedDoc.key,
              originalFileName: parsedDoc.fileName,
              mimeType: parsedDoc.mimeType,
            });
          }
        }

        if (documentsToInsert.length > 0) {
          await tx.insert(admissionDocuments).values(documentsToInsert);
        }

        await tx.insert(auditLogs).values({
          schoolId,
          userId: actor.userId,
          userEmail: actor.email,
          userRole: actor.role,
          action: "WRITE",
          tableName: "admission_applications",
          recordId: created.id,
          purposeId: "admission_data",
          ipAddress: clientContext.ipAddress || "0.0.0.0",
          userAgent: clientContext.userAgent || "AdmissionsWizard",
          metadata: {
            applicationNumber: created.applicationNumber,
            gradeAppliedFor: parsed.gradeAppliedFor,
            preferredClassId: parsed.preferredClassId ?? null,
            preferredSectionId: parsed.preferredSectionId ?? null,
            initialApaarConsentChoice: parsed.initialApaarConsentChoice,
            isCwsn: parsed.isCwsn,
          },
        });
      }

      return created;
    });

    return {
      success: true as const,
      applicationId: application?.id,
      applicationNumber: application?.applicationNumber,
    };
  } catch (error: any) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(
      `[submitAdmissionWizardApplicationService] traceId=${traceId}`,
      error,
    );
    if (error?.name === "ZodError") {
      return {
        success: false as const,
        message:
          "Please verify all required admission fields and format constraints.",
      };
    }
    return {
      success: false as const,
      message: `Failed to submit application (ref: ${traceId})`,
    };
  }
}

export async function submitMidYearApplicationService(
  school: { id: string; name: string; udiseCode?: string | null },
  actor: AdmissionsActor,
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

    try {
      assertTransferSchoolUdiseDistinct({
        admissionType: "TRANSFER",
        previousSchoolUdiseCode: parsed.previousSchoolUdiseCode ?? null,
        currentSchoolUdiseCode: school.udiseCode ?? null,
      });
    } catch (e: any) {
      return {
        success: false,
        message: e?.message || "Invalid previous school UDISE code.",
      };
    }

    const joiningIso = normalizeEffectiveDateOnly(parsed.joiningDate);
    const startIso = normalizeEffectiveDateOnly(activeYear.startDate);
    const endIso = normalizeEffectiveDateOnly(activeYear.endDate);
    if (
      !joiningIso ||
      (startIso && joiningIso < startIso) ||
      (endIso && joiningIso > endIso)
    ) {
      return {
        success: false,
        message: `Joining date must fall within the active academic year (${startIso || ""} to ${endIso || ""}).`,
      };
    }

    const canManualOverride =
      actor.role === "PRINCIPAL" || actor.role === "SUPER_ADMIN";
    let initialVerificationMethod =
      parsed.previousTcVerificationMethod ?? "UNVERIFIED";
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
          primaryContactMobileEncrypted: encryptData(
            parsed.primaryContactMobile,
          ),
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
          tcVerifiedById: tcVerifiedNow ? actor.userId : null,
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
        completedById: actor.userId,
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
            createdById: actor.userId,
          })
          .returning({ id: notices.id });
        releaseNoticeId = notice?.id ?? null;
      }

      await tx.insert(auditLogs).values({
        schoolId: school.id,
        userId: actor.userId,
        userEmail: actor.email,
        userRole: actor.role,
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
    console.error(
      `[submitMidYearApplicationService] traceId=${traceId}`,
      err,
    );
    return {
      success: false,
      message: `Unable to submit mid-year transfer application (ref: ${traceId}).`,
    };
  }
}

export async function getAdmissionDetailData(
  schoolId: string,
  applicationId: string,
) {
  const { application, schoolClasses } = await withTenant(
    schoolId,
    async (tx) => {
      const app = await tx.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
        with: {
          workflowSteps: {
            orderBy: [desc(admissionWorkflowSteps.stepNumber)],
          },
          documents: true,
        },
      });

      if (!app) {
        return { application: null, schoolClasses: [] as any[] };
      }

      const cls = await tx.query.classes.findMany({
        where: and(
          eq(classes.schoolId, schoolId),
          eq(classes.isActive, true),
          isNull(classes.deletedAt),
        ),
        with: {
          sections: {
            where: and(eq(sections.isActive, true), isNull(sections.deletedAt)),
          },
        },
        orderBy: [asc(classes.sortOrder), asc(classes.displayName)],
      });

      return { application: app, schoolClasses: cls };
    },
  );

  if (!application) return null;

  const availableClasses = schoolClasses.map((c: any) => ({
    id: c.id,
    name: c.displayName,
    sections: c.sections?.map((s: any) => ({ id: s.id, name: s.name })),
  }));

  const preferredClass = schoolClasses.find(
    (c: any) => c.id === application.preferredClassId,
  );
  const preferredSection = preferredClass?.sections?.find(
    (s: any) => s.id === application.preferredSectionId,
  );

  return {
    application: {
      id: application.id,
      applicationNumber: application.applicationNumber,
      createdAt: application.createdAt
        ? application.createdAt.toISOString()
        : null,
      status: application.status,
      enrolledStudentId: application.enrolledStudentId ?? null,
      preferredClassId: application.preferredClassId ?? null,
      preferredSectionId: application.preferredSectionId ?? null,
      preferredClassDisplay: preferredClass
        ? `${preferredClass.displayName}${preferredSection ? ` — Section ${preferredSection.name}` : ""}`
        : null,
      isMidYear: Boolean(application.isMidYear),
      joiningDate: application.joiningDate ?? null,
      lastClassCompleted: application.lastClassCompleted ?? null,
      previousSchool: application.previousSchool ?? null,
      previousSchoolName: application.previousSchoolName ?? null,
      previousSchoolUdiseCode: application.previousSchoolUdiseCode ?? null,
      previousSchoolBoard: application.previousSchoolBoard ?? null,
      previousSchoolTcNumber: application.previousSchoolTcNumber ?? null,
      previousSchoolWorkingDays: application.previousSchoolWorkingDays ?? 0,
      previousSchoolDaysPresent: application.previousSchoolDaysPresent ?? 0,
      previousMarksPercentage: application.previousMarksPercentage ?? null,
      previousTcVerificationMethod:
        application.previousTcVerificationMethod ?? null,
      sdmsDropboxStatus: application.sdmsDropboxStatus ?? null,
      pendingDuesAtPreviousSchool:
        application.pendingDuesAtPreviousSchool ?? null,
      applicantName: decryptData(application.applicantNameEncrypted) || "",
      gradeAppliedFor: application.gradeAppliedFor,
      gender: application.gender,
      dateOfBirth: application.dateOfBirth
        ? application.dateOfBirth.toISOString()
        : null,
      category: application.category,
      udiseSocialCategory: application.udiseSocialCategory ?? null,
      motherTongue: application.motherTongue ?? null,
      bloodGroup: application.bloodGroup ?? null,
      entranceScore: application.entranceScore ?? null,
      interviewScore: application.interviewScore ?? null,
      optInTransport: Boolean(application.optInTransport),
      optInHostel: Boolean(application.optInHostel),
      isRteApplicant: Boolean(application.isRteApplicant),
      knownPenNumber: application.knownPenNumber ?? null,
      knownApaarId: application.knownApaarId ?? null,
      initialApaarConsentChoice:
        application.initialApaarConsentChoice ?? "UNDECIDED",
      isCwsn: Boolean(application.isCwsn),
      cwsnImpairmentCode: application.cwsnImpairmentCode ?? null,
      aadhaarMasked: maskAadhaarForDisplay(
        decryptData(application.aadhaarNumberEncrypted),
      ),
      fatherName: decryptData(application.fatherNameEncrypted) || "",
      motherName: decryptData(application.motherNameEncrypted) || "",
      primaryContactMobile:
        decryptData(application.primaryContactMobileEncrypted) || "",
      primaryContactEmail:
        decryptData(application.primaryContactEmailEncrypted) || "",
      address: decryptData(application.addressEncrypted) || "",
      pincode: application.pincode,
      documents: (application.documents || []).map((d: any) => ({
        id: d.id,
        documentType: d.documentType,
        originalFileName: d.originalFileName,
        s3Key: d.s3Key,
        isVerified: Boolean(d.isVerified),
      })),
      workflowSteps: (application.workflowSteps || []).map((step: any) => ({
        id: step.id,
        stepNumber: step.stepNumber,
        stepName: step.stepName,
        status: step.status,
        completedAt: step.completedAt ? step.completedAt.toISOString() : null,
        notes: step.notes ?? null,
      })),
    },
    availableClasses,
  };
}

export async function getTcVerificationPageData(
  school: { id: string; name: string; udiseCode?: string | null },
  applicationId: string,
) {
  const application = await withTenant(school.id, (tx) =>
    tx.query.admissionApplications.findFirst({
      where: and(
        eq(admissionApplications.id, applicationId),
        eq(admissionApplications.schoolId, school.id),
      ),
      with: {
        documents: true,
      },
    }),
  );

  if (!application) return null;

  if (!application.isMidYear) {
    return {
      isMidYear: false as const,
      application: {
        id: application.id,
        applicationNumber: application.applicationNumber,
      },
    };
  }

  const studentName =
    decryptData(application.applicantNameEncrypted) || "Mid-Year Applicant";

  const docsWithUrls = await Promise.all(
    (application.documents || [])
      .filter(
        (d) =>
          d.documentType === "PREVIOUS_TC" ||
          d.documentType === "PREVIOUS_REPORT_CARD",
      )
      .map(async (d) => {
        let signedUrl: string | null = null;
        try {
          signedUrl = await getSignedDownloadUrl(
            d.s3Key,
            BUCKET_NAME,
            900,
            school.id,
          );
        } catch {
          signedUrl = null;
        }
        return {
          id: d.id,
          documentType: d.documentType,
          originalFileName: d.originalFileName,
          mimeType: d.mimeType,
          isVerified: d.isVerified,
          signedUrl,
        };
      }),
  );

  const releaseNoticeTemplate = buildSdmsReleaseNoticeContent({
    receivingSchoolName: school.name,
    receivingSchoolUdise: school.udiseCode ?? null,
    applicationNumber: application.applicationNumber,
    studentName,
    knownPenNumber: application.knownPenNumber,
    previousSchoolName: application.previousSchoolName,
    previousSchoolUdiseCode: application.previousSchoolUdiseCode,
    previousSchoolTcNumber: application.previousSchoolTcNumber,
    joiningDate: application.joiningDate,
  });

  return {
    isMidYear: true as const,
    application: {
      id: application.id,
      applicationNumber: application.applicationNumber,
      status: application.status,
      enrolledStudentId: application.enrolledStudentId ?? null,
      studentName,
      gradeAppliedFor: application.gradeAppliedFor,
      joiningDate: application.joiningDate,
      lastClassCompleted: application.lastClassCompleted,
      previousSchoolName: application.previousSchoolName,
      previousSchoolUdiseCode: application.previousSchoolUdiseCode,
      previousSchoolBoard: application.previousSchoolBoard,
      previousSchoolTcNumber: application.previousSchoolTcNumber,
      previousTcPortalUrl: application.previousTcPortalUrl,
      previousTcVerificationMethod: application.previousTcVerificationMethod,
      previousSchoolWorkingDays: application.previousSchoolWorkingDays ?? 0,
      previousSchoolDaysPresent: application.previousSchoolDaysPresent ?? 0,
      previousMarksPercentage: application.previousMarksPercentage,
      pendingDuesAtPreviousSchool: application.pendingDuesAtPreviousSchool,
      tcVerifiedAt: application.tcVerifiedAt
        ? application.tcVerifiedAt.toISOString()
        : null,
      sdmsDropboxStatus: application.sdmsDropboxStatus,
      knownPenNumber: application.knownPenNumber,
      knownApaarId: application.knownApaarId,
    },
    documents: docsWithUrls,
    releaseNoticeTemplate,
  };
}

export async function getEntrancePageData(schoolId: string) {
  return await withTenant(schoolId, async (tx) => {
    const [years, assessments, apps] = await Promise.all([
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, schoolId),
        columns: { id: true, label: true, isActive: true },
      }),
      tx.query.entranceAssessments.findMany({
        where: eq(entranceAssessments.schoolId, schoolId),
        orderBy: [desc(entranceAssessments.createdAt)],
      }),
      tx.query.admissionApplications.findMany({
        where: and(
          eq(admissionApplications.schoolId, schoolId),
          eq(admissionApplications.isRteApplicant, false),
        ),
        columns: {
          id: true,
          applicationNumber: true,
          gradeAppliedFor: true,
          status: true,
          entranceScore: true,
          interviewScore: true,
          meritRank: true,
        },
      }),
    ]);
    return { years, assessments, apps };
  });
}

export async function getRteCompliancePageData(schoolId: string) {
  return await withTenant(schoolId, async (tx) => {
    const [sectionRows, rteApps] = await Promise.all([
      tx.query.sections.findMany({
        where: and(eq(sections.schoolId, schoolId), eq(sections.isActive, true)),
        columns: {
          id: true,
          name: true,
          capacity: true,
          rteReservedSeats: true,
        },
      }),
      tx.query.admissionApplications.findMany({
        where: and(
          eq(admissionApplications.schoolId, schoolId),
          eq(admissionApplications.isRteApplicant, true),
        ),
        columns: {
          id: true,
          applicationNumber: true,
          gradeAppliedFor: true,
          rteCategory: true,
          rteDocumentVerified: true,
          rteVerificationStatus: true,
          status: true,
        },
      }),
    ]);
    return { sectionRows, rteApps };
  });
}

export async function enrollApplicantWithWelcome(
  schoolId: string,
  actor: AdmissionsActor,
  applicationId: string,
  options: EnrollApplicantOptions,
) {
  const clientContext = getClientRequestContext();

  const result = await StudentLifecycleEngine.enrollApplicant({
    schoolId,
    applicationId,
    ...(options.classId ? { classId: options.classId } : {}),
    ...(options.sectionId ? { sectionId: options.sectionId } : {}),
    ...(options.joiningDate ? { joiningDate: options.joiningDate } : {}),
    ...(options.allowPrincipalDropboxOverride
      ? { allowPrincipalDropboxOverride: true }
      : {}),
    performedByUserId: actor.userId,
    performedByUserEmail: actor.email,
    performedByUserRole: actor.role,
    requestIp: clientContext.ipAddress,
    userAgent: clientContext.userAgent,
  });

  let welcomeDelivery:
    | Awaited<ReturnType<typeof sendParentWelcomeNotification>>
    | undefined;
  try {
    const appData = await withTenant(schoolId, (tx) =>
      tx.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
      }),
    );

    if (appData?.primaryContactMobileEncrypted) {
      const bcrypt = await import("bcryptjs");
      const parentMobile = (
        decryptData(appData.primaryContactMobileEncrypted) || ""
      ).trim();
      const parentName = appData.fatherNameEncrypted
        ? decryptData(appData.fatherNameEncrypted) || undefined
        : undefined;
      const studentName =
        decryptData(appData.applicantNameEncrypted) || "Student";
      const parentEmail = (
        (appData.primaryContactEmailEncrypted
          ? decryptData(appData.primaryContactEmailEncrypted)
          : "") ||
        `${parentMobile.replace(/\D/g, "")}@parent.schoolmitra.local`
      )
        .trim()
        .toLowerCase();

      if (parentMobile) {
        await withTenant(schoolId, async (tx) => {
          let user = await tx.query.users.findFirst({
            where: and(
              eq(users.schoolId, schoolId),
              eq(users.email, parentEmail),
            ),
          });
          if (!user) {
            const passwordHash = await bcrypt.hash(parentMobile, 12);
            const [createdUser] = await tx
              .insert(users)
              .values({
                schoolId,
                email: parentEmail,
                mobileEncrypted: encryptData(parentMobile),
                mobileSearchHash: computeMobileSearchHash(parentMobile),
                passwordHash,
                mustChangePassword: true,
                isActive: true,
              })
              .returning();
            user = createdUser;
          }
          if (user) {
            const parentRole = await tx.query.roles.findFirst({
              where: eq(roles.name, "PARENT"),
            });
            if (parentRole) {
              const existingRole = await tx.query.userRoles.findFirst({
                where: and(
                  eq(userRoles.userId, user.id),
                  eq(userRoles.roleId, parentRole.id),
                ),
              });
              if (!existingRole) {
                await tx.insert(userRoles).values({
                  userId: user.id,
                  roleId: parentRole.id,
                  schoolId,
                });
              }
            }
          }
        });

        const basePortalUrl =
          process.env.NEXT_PUBLIC_APP_URL ||
          process.env.NEXTAUTH_URL ||
          (process.env.NODE_ENV === "production" ? "" : "http://localhost:3002");
        if (!basePortalUrl) {
          throw new Error("FATAL: NEXT_PUBLIC_APP_URL must be configured in production.");
        }
        const portalUrl = `${basePortalUrl.replace(/\/+$/, "")}/portal`;
        welcomeDelivery = await sendParentWelcomeNotification({
          parentEmail,
          parentMobile,
          ...(parentName ? { parentName } : {}),
          studentName,
          admissionNumber: result.admissionNumber,
          portalUrl,
          defaultPassword: parentMobile,
        });
      }
    }
  } catch (err) {
    console.error(
      "[enrollApplicantWithWelcome] Parent welcome notification failed (non-blocking):",
      err,
    );
  }

  return {
    success: true as const,
    studentId: result.studentId,
    admissionNumber: result.admissionNumber,
    alreadyEnrolled: result.alreadyEnrolled,
    capacityWarning: result.capacityWarning,
    welcomeDelivery,
  };
}

export async function updateAdmissionApplicationStatus(
  schoolId: string,
  actor: AdmissionsActor,
  applicationId: string,
  newStatus: string,
  options?: EnrollApplicantOptions,
) {
  try {
    const result = await withTenant(schoolId, async (tx) => {
      const application = await tx.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
        with: {
          workflowSteps: true,
        },
      });

      if (!application) {
        return { success: false as const, message: "Application not found" };
      }

      if (newStatus === "ENROLLED") {
        return { delegateEnroll: true as const };
      }

      const transitionCheck = validateAdmissionTransition(
        application.status,
        newStatus,
      );
      if (!transitionCheck.valid) {
        return {
          success: false as const,
          message: transitionCheck.error.message,
        };
      }

      const nextStepNumber = (application.workflowSteps?.length || 0) + 1;
      await tx.insert(admissionWorkflowSteps).values({
        applicationId: application.id,
        schoolId,
        stepNumber: nextStepNumber,
        stepName: transitionCheck.targetStatus,
        status: "COMPLETED",
        completedAt: new Date(),
        completedById: actor.userId,
        notes: `Status changed to ${transitionCheck.targetStatus}`,
      });

      await tx
        .update(admissionApplications)
        .set({
          status: transitionCheck.targetStatus,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(admissionApplications.id, applicationId),
            eq(admissionApplications.schoolId, schoolId),
          ),
        );

      return { success: true as const };
    });

    if ("delegateEnroll" in result && result.delegateEnroll) {
      return await enrollApplicantWithWelcome(schoolId, actor, applicationId, {
        ...(options?.classId ? { classId: options.classId } : {}),
        ...(options?.sectionId ? { sectionId: options.sectionId } : {}),
        ...(options?.joiningDate ? { joiningDate: options.joiningDate } : {}),
        ...(options?.allowPrincipalDropboxOverride
          ? { allowPrincipalDropboxOverride: true }
          : {}),
      });
    }

    return result;
  } catch (error: any) {
    if (
      error?.code === "TC_NOT_VERIFIED" ||
      error?.code === "SDMS_DROPBOX_PENDING" ||
      error?.code === "INVALID_JOINING_DATE"
    ) {
      return {
        success: false as const,
        errorCode: String(error.code),
        message: error.message || "Mid-year enrollment check failed.",
      };
    }
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[updateAdmissionApplicationStatus] traceId=${traceId}`, error);
    return {
      success: false as const,
      errorCode: "INTERNAL_ERROR",
      message: `Unable to update admission status (ref: ${traceId})`,
    };
  }
}

export async function verifyAdmissionDocumentService(
  schoolId: string,
  ctx: AdmissionsActor,
  documentId: string,
) {
  try {
    const clientContext = getClientRequestContext();
    const doc = await withTenant(schoolId, async (tx) => {
      const found = await tx.query.admissionDocuments.findFirst({
        where: and(
          eq(admissionDocuments.id, documentId),
          eq(admissionDocuments.schoolId, schoolId),
        ),
      });
      if (!found) return null;

      const now = new Date();
      await tx
        .update(admissionDocuments)
        .set({
          isVerified: true,
          verifiedById: ctx.userId,
          verifiedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(admissionDocuments.id, documentId),
            eq(admissionDocuments.schoolId, schoolId),
          ),
        );
      return found;
    });

    if (!doc) {
      return { success: false as const, message: "Document not found" };
    }

    await insertTenantAuditLogSafely({
      schoolId,
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "admission_documents",
      recordId: documentId,
      ipAddress: clientContext.ipAddress || "127.0.0.1",
      userAgent: clientContext.userAgent || "Fastify/VerifyAdmissionDocument",
      metadata: {
        event: "DOCUMENT_VERIFIED",
        applicationId: doc.applicationId,
        documentType: doc.documentType,
        fileName: doc.originalFileName,
      },
    });

    return { success: true as const, applicationId: doc.applicationId };
  } catch (error: any) {
    console.error("Failed to verify admission document:", error);
    return {
      success: false as const,
      message: error?.message || "Verification failed",
    };
  }
}

export async function rejectAdmissionDocumentService(
  schoolId: string,
  ctx: AdmissionsActor,
  documentId: string,
  rejectionReason?: string,
) {
  try {
    const clientContext = getClientRequestContext();
    const doc = await withTenant(schoolId, async (tx) => {
      const found = await tx.query.admissionDocuments.findFirst({
        where: and(
          eq(admissionDocuments.id, documentId),
          eq(admissionDocuments.schoolId, schoolId),
        ),
      });
      if (!found) return null;

      const now = new Date();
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
            eq(admissionDocuments.id, documentId),
            eq(admissionDocuments.schoolId, schoolId),
          ),
        );
      return found;
    });

    if (!doc) {
      return { success: false as const, message: "Document not found" };
    }

    await insertTenantAuditLogSafely({
      schoolId,
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "admission_documents",
      recordId: documentId,
      ipAddress: clientContext.ipAddress || "127.0.0.1",
      userAgent: clientContext.userAgent || "Fastify/RejectAdmissionDocument",
      metadata: {
        event: "DOCUMENT_REJECTED",
        reason: rejectionReason || "Rejected by administrator",
        applicationId: doc.applicationId,
        documentType: doc.documentType,
        fileName: doc.originalFileName,
      },
    });

    return { success: true as const, applicationId: doc.applicationId };
  } catch (error: any) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[rejectAdmissionDocumentService] traceId=${traceId}`, error);
    return {
      success: false as const,
      message: `Rejection failed (ref: ${traceId})`,
    };
  }
}
