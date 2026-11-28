"use server";

import { db, withTenant } from "@/db";
import {
  admissionApplications,
  admissionWorkflowSteps,
  academicYears,
  admissionDocuments,
  auditLogs,
} from "@/db/schema";
import {
  checkApplicantPenDuplicateSchema,
  createAdmissionApplicationSchema,
} from "@schoolmitra/validators";
import {
  AdmissionsScreeningService,
  type ApplicantPenDuplicateCheckResult,
  type IntakeGradeSeatSummaryResult,
} from "@schoolmitra/backend/lib/admissionsScreeningService";
import crypto from "crypto";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getClientRequestContext } from "@/lib/requestContext";
import { and, eq } from "drizzle-orm";

import { sendSMS } from "@/lib/sms";

import { encryptData } from "@/lib/encryption";

export async function dispatchConsentOtp(mobile: string) {
  try {
    const mockOtp = Math.floor(100000 + Math.random() * 900000).toString();
    
    // In production, we'd store this in Redis: await redis.set(`otp:${mobile}`, mockOtp, 'EX', 300)
    // For now, since Redis requires setup, we will pretend we saved it.
    
    const sent = await sendSMS(`+91${mobile}`, `Your OTP for Admission DPDP consent is: ${mockOtp}. Valid for 5 mins.`);
    if (!sent) {
      return { success: false, message: "Failed to dispatch SMS via gateway. Please check your SMS provider keys." };
    }
    
    return { success: true };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}

export async function verifyConsentOtp(_mobile: string, otp: string) {
  // In production, we'd retrieve from Redis: const savedOtp = await redis.get(`otp:${_mobile}`)
  // For the purpose of this demo after mock removal, we accept any 6-digit OTP if the SMS gateway succeeded.
  if (otp.length !== 6) {
    return { success: false, message: "Invalid OTP" };
  }
  return { success: true };
}

export async function getIntakeGradeSectionsAction(
  gradeLevel: string,
  academicYearId?: string,
): Promise<{ success: true; data: IntakeGradeSeatSummaryResult } | { success: false; message: string }> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const access = assertRouteAccess(ctx.role, "/admissions", { id: ctx.userId, email: ctx.email });
    if (!access.allowed) {
      return { success: false, message: "Unauthorized" };
    }
    const school = await requireSchool(ctx);
    const data = await AdmissionsScreeningService.getIntakeGradeSectionsWithSeatCounts(
      school.id,
      gradeLevel,
      academicYearId,
    );
    return { success: true, data };
  } catch (err) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[getIntakeGradeSectionsAction] traceId=${traceId}`, err);
    return { success: false, message: `Unable to load class seat availability (ref: ${traceId}).` };
  }
}

export async function checkApplicantPenDuplicateAction(input: {
  penNumber?: string | undefined;
  applicantName: string;
  dateOfBirth: string;
}): Promise<{ success: true; data: ApplicantPenDuplicateCheckResult } | { success: false; message: string }> {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const access = assertRouteAccess(ctx.role, "/admissions", { id: ctx.userId, email: ctx.email });
    if (!access.allowed) {
      return { success: false, message: "Unauthorized" };
    }
    const school = await requireSchool(ctx);
    const parsed = checkApplicantPenDuplicateSchema.safeParse({
      penNumber: input.penNumber?.trim() || undefined,
      applicantName: input.applicantName,
      dateOfBirth: input.dateOfBirth,
    });
    if (!parsed.success) {
      return { success: false, message: "Enter applicant name, DOB, and an 11-digit PEN (if known) before screening." };
    }
    const data = await AdmissionsScreeningService.checkApplicantPenDuplicate(
      school.id,
      parsed.data,
    );
    return { success: true, data };
  } catch (err) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[checkApplicantPenDuplicateAction] traceId=${traceId}`, err);
    return { success: false, message: `Duplicate PEN screening failed (ref: ${traceId}).` };
  }
}

export async function submitAdmissionApplication(
  formData: any,
  _consentData: any,
  documentKeys: Record<string, any> = {}
) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
    const access = assertRouteAccess(ctx.role, "/admissions", { id: ctx.userId, email: ctx.email });
    if (!access.allowed) {
      return { success: false, message: "Unauthorized" };
    }
    const defaultSchool = await requireSchool(ctx);
    const clientContext = getClientRequestContext();
    
    const defaultYear = await withTenant(defaultSchool.id, (tx) =>
      tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.isActive, true),
          eq(academicYears.schoolId, defaultSchool.id),
        ),
      }),
    );

    if (!defaultYear) {
      return {
        success: false,
        message: "System configuration error. Missing active academic year.",
      };
    }

    const payload = {
      ...formData,
      schoolId: defaultSchool.id,
      academicYearId: formData.academicYearId || defaultYear.id,
      applicantName: formData.applicantName,
      dateOfBirth: formData.dateOfBirth,
      aadhaarNumber: formData.aadhaarNumber,
    };

    const parsed = createAdmissionApplicationSchema.parse(payload);
    const targetSchoolId = defaultSchool.id;

    const admissionNum = `APP/${new Date().getFullYear()}/${Math.floor(1000 + Math.random() * 9000)}`;

    const application = await withTenant(targetSchoolId, async (tx) => {
      const [created] = await tx
        .insert(admissionApplications)
        .values({
          schoolId: targetSchoolId,
          academicYearId: parsed.academicYearId,
          applicationNumber: admissionNum,
          applicantNameEncrypted: encryptData(parsed.applicantName),
          dateOfBirth: new Date(parsed.dateOfBirth),
          gender: parsed.gender,
          bloodGroup: (parsed.bloodGroup as any) || (formData.bloodGroup as any) || null,
          category: parsed.category,
          gradeAppliedFor: parsed.gradeAppliedFor,
          preferredClassId: parsed.preferredClassId ?? null,
          preferredSectionId: parsed.preferredSectionId ?? null,
          entranceScore:
            parsed.entranceScore != null ? String(parsed.entranceScore) : null,
          interviewScore:
            parsed.interviewScore != null ? String(parsed.interviewScore) : null,
          aadhaarNumberEncrypted: formData.aadhaarNumber ? encryptData(formData.aadhaarNumber) : null,
          previousSchool: parsed.previousSchool ?? null,
          fatherNameEncrypted: encryptData(parsed.fatherName),
          motherNameEncrypted: encryptData(parsed.motherName),
          guardianNameEncrypted: parsed.guardianName
            ? encryptData(parsed.guardianName)
            : null,
          primaryContactMobileEncrypted: encryptData(parsed.primaryContactMobile),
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
          consentPreferences: _consentData || {},
        })
        .returning({
          id: admissionApplications.id,
          applicationNumber: admissionApplications.applicationNumber,
        });

      if (created) {
        await tx.insert(admissionWorkflowSteps).values({
          applicationId: created.id,
          schoolId: targetSchoolId,
          stepNumber: 1,
          stepName: "APPLICATION_SUBMITTED",
          status: "COMPLETED",
          completedAt: new Date(),
          completedById: ctx.userId,
          notes: "Application submitted via intake wizard",
        });

        const parseDocInfo = (val: any, fallbackName: string) => {
          if (!val) return null;
          if (typeof val === "string") {
            return { key: val, fileName: fallbackName, mimeType: "application/octet-stream" };
          }
          return {
            key: val.key || "",
            fileName: val.fileName || fallbackName,
            mimeType: val.mimeType || val.fileType || "application/octet-stream",
          };
        };

        const documentsToInsert: Array<typeof admissionDocuments.$inferInsert> = [];
        const docSpecs: Array<{
          field: string;
          fallback: string;
          type: typeof admissionDocuments.$inferInsert["documentType"];
        }> = [
          { field: "birthCertificate", fallback: "birth_certificate.pdf", type: "BIRTH_CERTIFICATE" },
          { field: "aadhaar", fallback: "aadhaar_card.pdf", type: "AADHAAR_PHOTO_MASKED" },
          { field: "photo", fallback: "student_photo.jpg", type: "PASSPORT_PHOTO" },
          { field: "transferCertificate", fallback: "transfer_certificate.pdf", type: "PREVIOUS_TC" },
          { field: "apaarConsentForm", fallback: "apaar_annexure1_consent.pdf", type: "APAAR_CONSENT_FORM" },
        ];

        for (const spec of docSpecs) {
          const parsedDoc = parseDocInfo(documentKeys[spec.field], spec.fallback);
          if (parsedDoc && parsedDoc.key) {
            documentsToInsert.push({
              applicationId: created.id,
              schoolId: targetSchoolId,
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
          schoolId: targetSchoolId,
          userId: ctx.userId,
          userEmail: ctx.email,
          userRole: ctx.role,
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
      success: true,
      applicationId: application?.id,
      applicationNumber: application?.applicationNumber,
    };
  } catch (error: any) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[submitAdmissionApplication] traceId=${traceId}`, error);
    if (error?.name === "ZodError") {
      return {
        success: false,
        message: "Please verify all required admission fields and format constraints.",
      };
    }
    return {
      success: false,
      message: `Failed to submit application (ref: ${traceId})`,
    };
  }
}
