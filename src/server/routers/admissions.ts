import { createTRPCRouter, protectedProcedure, principalProcedure } from "../trpc";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  admissionApplications,
  admissionDocuments,
  admissionWorkflowSteps,
} from "@/db/schema";
import {
  addToWaitlistSchema,
  checkApplicantPenDuplicateSchema,
  confirmParentNotificationSchema,
  createAdmissionApplicationSchema,
  createMidYearApplicationSchema,
  getPreviousGradeLevel,
  verifyTransferCertificateSchema,
  waitlistEntryActionSchema,
} from "@schoolmitra/validators";
import { generateUploadUrl } from "@/lib/s3";
import { logAuditEvent } from "@/lib/auditLogger";
import crypto from "crypto";
import { encryptData } from "@/lib/encryption";
import { AdmissionsScreeningService } from "@/lib/admissionsScreeningService";
import { previewMidYearFeeProration } from "@/lib/feeAssignmentEngine";
import { verifyApplicationTransferCertificate } from "@/lib/midYearTransferService";
import { StudentLifecycleEngine } from "@/lib/studentLifecycleEngine";
import { WaitlistService } from "@/lib/waitlistService";

import {
  generateApplicationNumber,
  generateMidYearApplicationNumber,
} from "@/lib/sequenceGenerator";

const ALLOWED_MIME_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"] as const;

function resolveTenantSchoolId(ctx: {
  session?: { user?: { schoolId?: string | null; role: string } } | null;
}): string {
  const schoolId = ctx.session?.user?.schoolId;
  if (!schoolId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "School context could not be derived from authenticated session.",
    });
  }
  return schoolId;
}

export const admissionsRouter = createTRPCRouter({
  getUploadUrl: protectedProcedure
    .input(
      z.object({
        fileName: z.string().min(1),
        mimeType: z.enum(ALLOWED_MIME_TYPES, {
          errorMap: () => ({ message: "Only PDF, JPEG, PNG, and WEBP files are permitted" }),
        }),
        fileSizeBytes: z.number().max(10 * 1024 * 1024, "File size must not exceed 10 MB").optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const userSchoolId = ctx.session?.user?.schoolId;
      const keyPrefix = userSchoolId ? `schools/${userSchoolId}/admissions` : "admissions";
      const key = `${keyPrefix}/${crypto.randomUUID()}-${input.fileName}`;
      const url = await generateUploadUrl(
        key,
        process.env.S3_BUCKET || "schoolmitra-docs",
        input.mimeType,
      );
      return { uploadUrl: url, key };
    }),

  getIntakeGradeSections: principalProcedure
    .input(
      z.object({
        gradeLevel: z.string().min(1),
        academicYearId: z.string().uuid().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await AdmissionsScreeningService.getIntakeGradeSectionsWithSeatCounts(
        schoolId,
        input.gradeLevel,
        input.academicYearId,
      );
    }),

  checkApplicantPenDuplicate: principalProcedure
    .input(checkApplicantPenDuplicateSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await AdmissionsScreeningService.checkApplicantPenDuplicate(
        schoolId,
        input,
      );
    }),

  getEnrollmentSummary: principalProcedure
    .input(z.object({ applicationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const summary = await StudentLifecycleEngine.getEnrollmentSummary(
        schoolId,
        input.applicationId,
      );
      if (!summary) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Admission application not found.",
        });
      }
      return summary;
    }),

  confirmParentNotification: principalProcedure
    .input(confirmParentNotificationSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user;
      return await StudentLifecycleEngine.confirmParentNotification(
        schoolId,
        input.applicationId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
      );
    }),

  listWaitlist: principalProcedure
    .input(
      z
        .object({
          gradeLevel: z.string().optional(),
          academicYearId: z.string().uuid().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await WaitlistService.listWaitlistByGrade(schoolId, input ?? {});
    }),

  addToWaitlist: principalProcedure
    .input(addToWaitlistSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user;
      const result = await WaitlistService.addToWaitlist(
        schoolId,
        input.applicationId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
      );
      if (!result.success) {
        throw new TRPCError({
          code:
            result.errorCode === "FORBIDDEN"
              ? "FORBIDDEN"
              : result.errorCode === "APPLICATION_NOT_FOUND"
                ? "NOT_FOUND"
                : "BAD_REQUEST",
          message: result.error,
        });
      }
      return result;
    }),

  offerWaitlistSeat: principalProcedure
    .input(waitlistEntryActionSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user;
      const result = await WaitlistService.offerWaitlistSeat(
        schoolId,
        input.waitlistId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
      );
      if (!result.success) {
        throw new TRPCError({
          code:
            result.errorCode === "FORBIDDEN"
              ? "FORBIDDEN"
              : result.errorCode === "NOT_FOUND"
                ? "NOT_FOUND"
                : "BAD_REQUEST",
          message: result.error,
        });
      }
      return result;
    }),

  expireWaitlistOffer: principalProcedure
    .input(waitlistEntryActionSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user;
      const result = await WaitlistService.expireWaitlistOffer(
        schoolId,
        input.waitlistId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
      );
      if (!result.success) {
        throw new TRPCError({
          code: result.errorCode === "FORBIDDEN" ? "FORBIDDEN" : "NOT_FOUND",
          message: result.error,
        });
      }
      return result;
    }),

  submitApplication: protectedProcedure
    .input(createAdmissionApplicationSchema)
    .mutation(async ({ ctx, input }) => {
      const targetSchoolId = ctx.session?.user?.schoolId || input.schoolId;
      if (!targetSchoolId) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "School context could not be derived from authenticated session.",
        });
      }

      // Cross-tenant protection: If user provided schoolId differs from session schoolId
      if (ctx.session?.user?.schoolId && input.schoolId && input.schoolId !== ctx.session.user.schoolId) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Cross-tenant admission submission attempt denied.",
        });
      }

      const applicationNumber = await generateApplicationNumber(targetSchoolId, undefined, ctx.db);

      const [application] = await ctx.db
        .insert(admissionApplications)
        .values({
          schoolId: targetSchoolId,
          academicYearId: input.academicYearId,
          applicationNumber,
          applicantNameEncrypted: encryptData(input.applicantName),
          dateOfBirth: new Date(input.dateOfBirth),
          gender: input.gender,
          category: input.category,
          gradeAppliedFor: input.gradeAppliedFor,
          preferredClassId: input.preferredClassId ?? null,
          preferredSectionId: input.preferredSectionId ?? null,
          entranceScore:
            input.entranceScore != null ? String(input.entranceScore) : null,
          interviewScore:
            input.interviewScore != null ? String(input.interviewScore) : null,
          previousSchool: input.previousSchool ?? null,
          fatherNameEncrypted: encryptData(input.fatherName),
          motherNameEncrypted: encryptData(input.motherName),
          guardianNameEncrypted: input.guardianName
            ? encryptData(input.guardianName)
            : null,
          primaryContactMobileEncrypted: encryptData(
            input.primaryContactMobile,
          ),
          primaryContactEmailEncrypted: encryptData(input.primaryContactEmail),
          addressEncrypted: encryptData(input.address),
          pincode: input.pincode,
          isRteApplicant: input.isRteApplicant,
          isTransferStudent: input.isTransferStudent ?? false,
          knownPenNumber: input.knownPenNumber ?? null,
          knownApaarId: input.knownApaarId ?? null,
          initialApaarConsentChoice: input.initialApaarConsentChoice ?? "UNDECIDED",
          udiseSocialCategory: input.udiseSocialCategory ?? input.category,
          motherTongue: input.motherTongue ?? null,
          isCwsn: Boolean(input.isCwsn),
          cwsnImpairmentCode: input.isCwsn
            ? (input.cwsnImpairmentCode ?? null)
            : null,
          hasSiblingInSchool: input.hasSiblingInSchool,
          siblingStudentId: input.siblingStudentId ?? null,
        })
        .returning({
          id: admissionApplications.id,
          applicationNumber: admissionApplications.applicationNumber,
        });

      if (application) {
        await ctx.db.insert(admissionWorkflowSteps).values({
          applicationId: application.id,
          schoolId: targetSchoolId,
          stepNumber: 1,
          stepName: "APPLICATION_SUBMITTED",
          status: "COMPLETED",
          completedAt: new Date(),
          notes: "Application submitted successfully",
        });

        // Log the PII write
        await logAuditEvent(ctx, {
          action: "WRITE",
          tableName: "admission_applications",
          recordId: application.id,
          purposeId: "admission_data",
          schoolId: targetSchoolId,
        });
      }

      return application;
    }),

  previewMidYearFeeProration: principalProcedure
    .input(
      z.object({
        academicYearId: z.string().uuid().optional(),
        classId: z.string().uuid(),
        joiningDate: z.string().date(),
        optInTransport: z.boolean().optional(),
        optInHostel: z.boolean().optional(),
        isRteApplicant: z.boolean().optional(),
        hasSiblingInSchool: z.boolean().optional(),
        isStaffWard: z.boolean().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await previewMidYearFeeProration(schoolId, input);
    }),

  verifyTransferCertificate: principalProcedure
    .input(verifyTransferCertificateSchema)
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user;
      const result = await verifyApplicationTransferCertificate(
        schoolId,
        input,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
      );
      if (!result.success) {
        throw new TRPCError({
          code:
            result.errorCode === "FORBIDDEN" ||
            result.errorCode === "PRINCIPAL_OVERRIDE_REQUIRED"
              ? "FORBIDDEN"
              : result.errorCode === "NOT_FOUND"
                ? "NOT_FOUND"
                : "BAD_REQUEST",
          message: result.error,
        });
      }
      return result;
    }),

  submitMidYearApplication: principalProcedure
    .input(
      createMidYearApplicationSchema.and(
        z.object({
          documents: z
            .array(
              z.object({
                documentType: z.enum([
                  "BIRTH_CERTIFICATE",
                  "AADHAAR_PHOTO_MASKED",
                  "PREVIOUS_TC",
                  "VACCINATION_RECORD",
                  "PASSPORT_PHOTO",
                  "CASTE_CERTIFICATE",
                  "INCOME_CERTIFICATE",
                  "DISABILITY_CERTIFICATE",
                  "APAAR_CONSENT_FORM",
                  "PREVIOUS_REPORT_CARD",
                  "OTHER",
                ]),
                s3Key: z.string().min(1),
                originalFileName: z.string().min(1),
                mimeType: z.string().min(1),
              }),
            )
            .optional(),
        }),
      ),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user;
      const resolvedLastClass =
        input.lastClassCompleted ?? getPreviousGradeLevel(input.gradeAppliedFor);

      return await ctx.db.transaction(async (tx: any) => {
        const applicationNumber = await generateMidYearApplicationNumber(
          schoolId,
          { year: new Date(input.joiningDate).getUTCFullYear() },
          tx,
        );

        const [created] = await tx
          .insert(admissionApplications)
          .values({
            schoolId,
            academicYearId: input.academicYearId,
            applicationNumber,
            applicantNameEncrypted: encryptData(input.applicantName),
            dateOfBirth: new Date(input.dateOfBirth),
            gender: input.gender,
            bloodGroup: input.bloodGroup ?? null,
            category: input.category,
            gradeAppliedFor: input.gradeAppliedFor,
            preferredClassId: input.preferredClassId ?? null,
            preferredSectionId: input.preferredSectionId ?? null,
            previousSchool: input.previousSchoolName,
            previousSchoolName: input.previousSchoolName,
            previousSchoolUdiseCode: input.previousSchoolUdiseCode ?? null,
            previousSchoolTcNumber: input.previousSchoolTcNumber,
            previousSchoolBoard: input.previousSchoolBoard ?? null,
            previousTcPortalUrl: input.previousTcPortalUrl || null,
            previousTcVerificationMethod:
              input.previousTcVerificationMethod ?? "UNVERIFIED",
            previousSchoolWorkingDays: input.previousSchoolWorkingDays ?? 0,
            previousSchoolDaysPresent: input.previousSchoolDaysPresent ?? 0,
            previousMarksPercentage:
              input.previousMarksPercentage != null
                ? input.previousMarksPercentage.toFixed(2)
                : null,
            pendingDuesAtPreviousSchool:
              input.pendingDuesAtPreviousSchool != null
                ? input.pendingDuesAtPreviousSchool.toFixed(2)
                : null,
            sdmsDropboxStatus:
              input.sdmsDropboxStatus ?? "PENDING_PREVIOUS_SCHOOL_RELEASE",
            isTransferStudent: true,
            isMidYear: true,
            joiningDate: input.joiningDate,
            lastClassCompleted: resolvedLastClass,
            knownPenNumber: input.knownPenNumber ?? null,
            knownApaarId: input.knownApaarId ?? null,
            initialApaarConsentChoice:
              input.initialApaarConsentChoice ?? "UNDECIDED",
            udiseSocialCategory: input.udiseSocialCategory ?? input.category,
            motherTongue: input.motherTongue ?? null,
            isCwsn: Boolean(input.isCwsn),
            cwsnImpairmentCode: input.isCwsn
              ? (input.cwsnImpairmentCode ?? null)
              : null,
            fatherNameEncrypted: encryptData(input.fatherName),
            motherNameEncrypted: encryptData(input.motherName),
            guardianNameEncrypted: input.guardianName
              ? encryptData(input.guardianName)
              : null,
            primaryContactMobileEncrypted: encryptData(
              input.primaryContactMobile,
            ),
            primaryContactEmailEncrypted: encryptData(
              input.primaryContactEmail,
            ),
            addressEncrypted: encryptData(input.address),
            pincode: input.pincode,
            state: input.state ?? null,
            district: input.district ?? null,
            isRteApplicant: input.isRteApplicant,
            optInTransport: input.optInTransport,
            optInHostel: input.optInHostel,
            hasSiblingInSchool: input.hasSiblingInSchool,
            siblingStudentId: input.siblingStudentId ?? null,
            consentRecordedAt: new Date(),
            consentPreferences: input.consentPreferences ?? {},
          })
          .returning({
            id: admissionApplications.id,
            applicationNumber: admissionApplications.applicationNumber,
          });

        if (created && input.documents?.length) {
          await tx.insert(admissionDocuments).values(
            input.documents.map((doc) => ({
              applicationId: created.id,
              schoolId,
              documentType: doc.documentType,
              s3Key: doc.s3Key,
              originalFileName: doc.originalFileName,
              mimeType: doc.mimeType,
            })),
          );
        }

        if (created) {
          await tx.insert(admissionWorkflowSteps).values({
            applicationId: created.id,
            schoolId,
            stepNumber: 1,
            stepName: "MID_YEAR_APPLICATION_SUBMITTED",
            status: "COMPLETED",
            completedAt: new Date(),
            completedById: user.id,
            notes: `Mid-year transfer application ${created.applicationNumber} submitted`,
          });

          await logAuditEvent(ctx, {
            action: "WRITE",
            tableName: "admission_applications",
            recordId: created.id,
            purposeId: "mid_year_admission",
            schoolId,
          });
        }

        return created;
      });
    }),
});
