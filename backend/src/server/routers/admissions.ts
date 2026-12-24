import { createTRPCRouter, protectedProcedure, principalProcedure } from "../trpc";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  admissionApplications,
  admissionDocuments,
  admissionWorkflowSteps,
} from "@schoolmitra/database/schema";
import {
  addToWaitlistSchema,
  checkApplicantPenDuplicateSchema,
  confirmParentNotificationSchema,
  createAdmissionApplicationSchema,
  createEntranceAssessmentSchema,
  createMidYearApplicationSchema,
  duplicateOverrideSchema,
  getPreviousGradeLevel,
  recordEntranceScoreSchema,
  rteVerificationSchema,
  verifyTransferCertificateSchema,
  waitlistEntryActionSchema,
} from "@schoolmitra/validators";
import { generateUploadUrl } from "@/lib/s3";
import { logAuditEvent } from "@/lib/auditLogger";
import crypto from "crypto";
import { encryptData } from "@/lib/encryption";
import { withTenant } from "@/lib/tenant";
import { getCachedSchool } from "@/lib/schoolCache";
import {
  AdmissionsScreeningService,
  overrideApplicationDuplicateFlag,
} from "@/lib/admissionsScreeningService";
import {
  approveAndReleaseMeritList,
  createEntranceAssessment,
  recordEntranceScore,
} from "@/lib/entranceMeritService";
import {
  exportRteComplianceCsv,
  verifyRteApplication,
} from "@/lib/rteComplianceService";
import {
  dispatchConsentOtpService,
  enrollApplicantWithWelcome,
  getAdmissionDetailData,
  getAdmissionsDashboardData,
  getEntrancePageData,
  getMidYearAdmissionWizardData,
  getNewAdmissionWizardData,
  getRteCompliancePageData,
  getTcVerificationPageData,
  rejectAdmissionDocumentService,
  submitAdmissionWizardApplicationService,
  submitMidYearApplicationService,
  updateAdmissionApplicationStatus,
  verifyAdmissionDocumentService,
  verifyConsentOtpService,
} from "@/lib/admissions/admissionsService";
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
  getDashboard: principalProcedure
    .input(z.object({ filter: z.string().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await getAdmissionsDashboardData(schoolId, input?.filter);
    }),

  getNewWizardData: principalProcedure.query(async ({ ctx }) => {
    const schoolId = resolveTenantSchoolId(ctx);
    const school = await getCachedSchool(schoolId);
    if (!school) {
      throw new TRPCError({ code: "NOT_FOUND", message: "School not found." });
    }
    return await getNewAdmissionWizardData({
      id: school.id,
      name: school.name,
      udiseCode: school.udiseCode ?? null,
    });
  }),

  getMidYearWizardData: principalProcedure.query(async ({ ctx }) => {
    const schoolId = resolveTenantSchoolId(ctx);
    const school = await getCachedSchool(schoolId);
    if (!school) {
      throw new TRPCError({ code: "NOT_FOUND", message: "School not found." });
    }
    return await getMidYearAdmissionWizardData({
      id: school.id,
      name: school.name,
      udiseCode: school.udiseCode ?? null,
    });
  }),

  getDetail: principalProcedure
    .input(z.object({ applicationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const detail = await getAdmissionDetailData(schoolId, input.applicationId);
      if (!detail) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Admission application not found.",
        });
      }
      return detail;
    }),

  getTcVerificationData: principalProcedure
    .input(z.object({ applicationId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const school = await getCachedSchool(schoolId);
      if (!school) {
        throw new TRPCError({ code: "NOT_FOUND", message: "School not found." });
      }
      const data = await getTcVerificationPageData(
        { id: school.id, name: school.name, udiseCode: school.udiseCode ?? null },
        input.applicationId,
      );
      if (!data) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Admission application not found.",
        });
      }
      return data;
    }),

  dispatchConsentOtp: principalProcedure
    .input(z.object({ mobile: z.string().min(6) }))
    .mutation(async ({ input }) => {
      return await dispatchConsentOtpService(input.mobile);
    }),

  verifyConsentOtp: principalProcedure
    .input(z.object({ mobile: z.string().min(1), otp: z.string().min(1) }))
    .mutation(async ({ input }) => {
      return await verifyConsentOtpService(input.mobile, input.otp);
    }),

  submitWizardApplication: principalProcedure
    .input(
      z.object({
        formData: z.record(z.any()),
        consentData: z.record(z.any()).optional(),
        documentKeys: z.record(z.any()).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await submitAdmissionWizardApplicationService(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input.formData,
        input.consentData ?? {},
        input.documentKeys ?? {},
      );
    }),

  submitMidYearWizardApplication: principalProcedure
    .input(
      z.object({
        formData: z.record(z.any()),
        consentData: z.record(z.any()).optional(),
        documentKeys: z.record(z.any()).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const school = await getCachedSchool(schoolId);
      if (!school) {
        throw new TRPCError({ code: "NOT_FOUND", message: "School not found." });
      }
      const user = ctx.session!.user!;
      return await submitMidYearApplicationService(
        { id: school.id, name: school.name, udiseCode: school.udiseCode ?? null },
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input.formData,
        input.consentData ?? {},
        input.documentKeys ?? {},
      );
    }),

  updateStatus: principalProcedure
    .input(
      z.object({
        applicationId: z.string().uuid(),
        newStatus: z.string().min(1),
        options: z
          .object({
            classId: z.string().uuid().optional(),
            sectionId: z.string().uuid().optional(),
            joiningDate: z.string().optional(),
            allowPrincipalDropboxOverride: z.boolean().optional(),
          })
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await updateAdmissionApplicationStatus(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input.applicationId,
        input.newStatus,
        input.options,
      );
    }),

  enrollApplicant: principalProcedure
    .input(
      z.object({
        applicationId: z.string().uuid(),
        options: z
          .object({
            classId: z.string().uuid().optional(),
            sectionId: z.string().uuid().optional(),
            joiningDate: z.string().optional(),
            allowPrincipalDropboxOverride: z.boolean().optional(),
          })
          .default({}),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await enrollApplicantWithWelcome(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input.applicationId,
        input.options,
      );
    }),

  verifyDocument: principalProcedure
    .input(z.object({ documentId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await verifyAdmissionDocumentService(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input.documentId,
      );
    }),

  rejectDocument: principalProcedure
    .input(
      z.object({
        documentId: z.string().uuid(),
        rejectionReason: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      const user = ctx.session!.user!;
      return await rejectAdmissionDocumentService(
        schoolId,
        {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        },
        input.documentId,
        input.rejectionReason,
      );
    }),

  entrance: createTRPCRouter({
    getData: principalProcedure.query(async ({ ctx }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await getEntrancePageData(schoolId);
    }),
    createAssessment: principalProcedure
      .input(createEntranceAssessmentSchema)
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const user = ctx.session!.user!;
        return await createEntranceAssessment(schoolId, input, {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        });
      }),
    recordScore: principalProcedure
      .input(recordEntranceScoreSchema)
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const user = ctx.session!.user!;
        return await recordEntranceScore(schoolId, input, {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        });
      }),
    approveMeritList: principalProcedure
      .input(
        z.object({
          assessmentId: z.string().uuid(),
          availableGeneralSeats: z.number().int().nonnegative(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const user = ctx.session!.user!;
        if (user.role !== "SUPER_ADMIN" && user.role !== "PRINCIPAL") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only Principal or Super Admin may approve and release the merit list.",
          });
        }
        return await approveAndReleaseMeritList(
          schoolId,
          input.assessmentId,
          input.availableGeneralSeats,
          {
            userId: user.id,
            email: user.email || "admin@schoolmitra.internal",
            role: user.role,
          },
        );
      }),
    overrideDuplicateFlag: principalProcedure
      .input(duplicateOverrideSchema)
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const user = ctx.session!.user!;
        if (user.role !== "SUPER_ADMIN" && user.role !== "PRINCIPAL") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only Principal or Super Admin may override duplicate applicant flags.",
          });
        }
        return await overrideApplicationDuplicateFlag(
          schoolId,
          input.applicationId,
          input.reason,
          {
            userId: user.id,
            email: user.email || "admin@schoolmitra.internal",
            role: user.role,
          },
        );
      }),
  }),

  rte: createTRPCRouter({
    getData: principalProcedure.query(async ({ ctx }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await getRteCompliancePageData(schoolId);
    }),
    verifyApplication: principalProcedure
      .input(rteVerificationSchema)
      .mutation(async ({ ctx, input }) => {
        const schoolId = resolveTenantSchoolId(ctx);
        const user = ctx.session!.user!;
        return await verifyRteApplication(schoolId, input, {
          userId: user.id,
          email: user.email || "admin@schoolmitra.internal",
          role: user.role,
        });
      }),
    exportCsv: principalProcedure.query(async ({ ctx }) => {
      const schoolId = resolveTenantSchoolId(ctx);
      return await exportRteComplianceCsv(schoolId);
    }),
  }),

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

      const application = await withTenant(targetSchoolId, async (tx) => {
        const applicationNumber = await generateApplicationNumber(targetSchoolId, undefined, tx);

        const [created] = await tx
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

        if (created) {
          await tx.insert(admissionWorkflowSteps).values({
            applicationId: created.id,
            schoolId: targetSchoolId,
            stepNumber: 1,
            stepName: "APPLICATION_SUBMITTED",
            status: "COMPLETED",
            completedAt: new Date(),
            notes: "Application submitted successfully",
          });
        }
        return created;
      });

      if (application) {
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

      return await withTenant(schoolId, async (tx: any) => {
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
