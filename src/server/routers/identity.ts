import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@schoolmitra/database";
import { schools } from "@schoolmitra/database/schema";
import { createTRPCRouter, principalProcedure } from "../trpc";
import { loadIdIssuanceWorkspace } from "@/lib/students/idIssuanceWorkspace";
import {
  getSchoolIdentitySettings,
  updateSchoolIdentitySettings,
} from "@/lib/schoolIdentitySettings";
import { RollNumberService } from "@/lib/rollNumberService";
import { StudentIdService } from "@/lib/studentIdService";
import { PenService } from "@/lib/penService";
import { ApaarConsentService } from "@/lib/apaarConsentService";
import { ApaarIdService } from "@/lib/apaarIdService";
import { SdmsReconciliationService } from "@/lib/sdmsReconciliationService";
import {
  schoolIdentitySettingsSchema,
  previewRollNumbersInputSchema,
  batchIdInputSchema,
  generateStudentIdInputSchema,
  recordPenInputSchema,
  overridePenInputSchema,
  recordApaarConsentInputSchema,
  withdrawApaarConsentInputSchema,
  updateDemographicMatchInputSchema,
  requestApaarInputSchema,
  recordApaarInputSchema,
  overrideApaarInputSchema,
  importSdmsReconciliationInputSchema,
} from "@schoolmitra/validators";

function resolveIdentityTenantSchoolId(
  ctx: {
    session?: { user?: { schoolId?: string | null; role: string } } | null;
  },
  requestedSchoolId?: string,
): string {
  const userSchoolId = ctx.session?.user?.schoolId;
  const role = ctx.session?.user?.role;

  if (userSchoolId) {
    if (requestedSchoolId && requestedSchoolId !== userSchoolId) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Cross-tenant identity operation denied.",
      });
    }
    return userSchoolId;
  }

  if (role === "SUPER_ADMIN" && requestedSchoolId) {
    return requestedSchoolId;
  }

  throw new TRPCError({
    code: "BAD_REQUEST",
    message: "No active school context found for student identity operation.",
  });
}

function throwMappedServiceError(errorCode: string, message: string): never {
  if (errorCode === "FORBIDDEN" || errorCode === "VERIFIED_PEN_LOCKED") {
    throw new TRPCError({ code: "FORBIDDEN", message });
  }
  if (
    errorCode === "NOT_FOUND" ||
    errorCode === "STUDENT_NOT_FOUND" ||
    errorCode === "SECTION_NOT_FOUND" ||
    errorCode === "SCHOOL_NOT_FOUND"
  ) {
    throw new TRPCError({ code: "NOT_FOUND", message });
  }
  if (
    errorCode === "STUDENT_SET_CHANGED" ||
    errorCode === "PEN_EXISTS" ||
    errorCode === "ALREADY_GENERATED" ||
    errorCode === "APAAR_ALREADY_GENERATED" ||
    errorCode === "ALREADY_WITHDRAWN" ||
    errorCode === "COLLISION"
  ) {
    throw new TRPCError({ code: "CONFLICT", message });
  }
  throw new TRPCError({ code: "BAD_REQUEST", message });
}

function buildActor(user: { id: string; email?: string | null; role: string }) {
  return {
    userId: user.id,
    email: user.email || "admin@schoolmitra.internal",
    role: user.role,
  };
}

export const identityRouter = createTRPCRouter({
  getWorkspace: principalProcedure
    .input(
      z
        .object({
          schoolId: z.string().uuid().optional(),
          academicYearId: z.string().uuid().optional(),
          sectionId: z.string().uuid().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      let schoolId = ctx.session?.user?.schoolId || "";
      if (input?.schoolId) {
        if (schoolId && input.schoolId !== schoolId) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Cross-tenant identity operation denied.",
          });
        }
        schoolId = input.schoolId;
      }
      if (!schoolId && ctx.session?.user?.role === "SUPER_ADMIN") {
        const activeSchool = await db.query.schools.findFirst({
          where: eq(schools.isActive, true),
          columns: { id: true },
        });
        schoolId = activeSchool?.id || "";
      }
      if (!schoolId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "No active school context found for student identity operation.",
        });
      }
      return await loadIdIssuanceWorkspace(schoolId, {
        ...(input?.academicYearId ? { academicYearId: input.academicYearId } : {}),
        ...(input?.sectionId ? { sectionId: input.sectionId } : {}),
      });
    }),

  getSettings: principalProcedure
    .input(z.object({ schoolId: z.string().uuid().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input?.schoolId);
      return getSchoolIdentitySettings(schoolId);
    }),

  updateSettings: principalProcedure
    .input(
      schoolIdentitySettingsSchema.partial().extend({
        schoolId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const { schoolId: _ignored, ...settingsPatch } = input;
      const cleanPatch = {
        ...(settingsPatch.lateAdmissionRollPolicy !== undefined
          ? { lateAdmissionRollPolicy: settingsPatch.lateAdmissionRollPolicy }
          : {}),
        ...(settingsPatch.studentIdPattern !== undefined
          ? { studentIdPattern: settingsPatch.studentIdPattern }
          : {}),
        ...(settingsPatch.apaarMode !== undefined
          ? { apaarMode: settingsPatch.apaarMode }
          : {}),
        ...(settingsPatch.apaarPrefixRegex !== undefined
          ? { apaarPrefixRegex: settingsPatch.apaarPrefixRegex }
          : {}),
        ...(settingsPatch.dpoContactEmail !== undefined
          ? { dpoContactEmail: settingsPatch.dpoContactEmail }
          : {}),
      };
      const res = await updateSchoolIdentitySettings(
        schoolId,
        cleanPatch,
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  listStaleSections: principalProcedure
    .input(
      z.object({
        academicYearId: z.string().uuid(),
        schoolId: z.string().uuid().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      return RollNumberService.listStaleSections(
        schoolId,
        input.academicYearId,
      );
    }),

  getSectionRoster: principalProcedure
    .input(
      z.object({
        academicYearId: z.string().uuid(),
        sectionId: z.string().uuid(),
        schoolId: z.string().uuid().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      return RollNumberService.getSectionIdentityRoster(
        schoolId,
        input.academicYearId,
        input.sectionId,
      );
    }),

  previewRollBatch: principalProcedure
    .input(
      previewRollNumbersInputSchema.extend({
        schoolId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const res = await RollNumberService.previewBatch(
        schoolId,
        {
          academicYearId: input.academicYearId,
          classId: input.classId,
          sectionId: input.sectionId,
          cutoffDate: input.cutoffDate,
          policy: input.policy,
        },
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  approveRollBatch: principalProcedure
    .input(batchIdInputSchema.extend({ schoolId: z.string().uuid().optional() }))
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const res = await RollNumberService.approveBatch(
        schoolId,
        input.batchId,
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  commitRollBatch: principalProcedure
    .input(batchIdInputSchema.extend({ schoolId: z.string().uuid().optional() }))
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const res = await RollNumberService.commitBatch(
        schoolId,
        input.batchId,
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  generateStudentId: principalProcedure
    .input(
      generateStudentIdInputSchema.extend({
        schoolId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      if (input.forceRegenerate && user.role !== "SUPER_ADMIN") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message:
            "Student Identifier is immutable once issued. SUPER_ADMIN authorization is required to regenerate.",
        });
      }
      const res = await StudentIdService.generate(
        schoolId,
        input.studentId,
        buildActor(user),
        { forceRegenerate: input.forceRegenerate },
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  generateMissingStudentIds: principalProcedure
    .input(
      z.object({
        studentIds: z.array(z.string().uuid()).min(1).max(500),
        schoolId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const res = await StudentIdService.generateMissing(
        schoolId,
        input.studentIds,
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: res.error || "Failed to generate student IDs.",
        });
      }
      return res;
    }),

  recordPen: principalProcedure
    .input(
      recordPenInputSchema.extend({
        schoolId: z.string().uuid().optional(),
        udiseTransferStatus: z
          .enum([
            "NOT_APPLICABLE",
            "WAITING_PREVIOUS_SCHOOL_DROPBOX",
            "READY_FOR_IMPORT",
            "IMPORTED_IN_UDISE",
          ])
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const res = await PenService.recordPen(
        schoolId,
        {
          studentId: input.studentId,
          penNumber: input.penNumber,
          stateStudentCode: input.stateStudentCode,
          udiseEnrolledUnder: input.udiseEnrolledUnder,
          udiseTransferStatus: input.udiseTransferStatus,
          notes: input.notes,
        },
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  overridePen: principalProcedure
    .input(overridePenInputSchema.extend({ schoolId: z.string().uuid().optional() }))
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      if (user.role !== "PRINCIPAL") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Forbidden: Only the Principal may override a verified student PEN.",
        });
      }
      const res = await PenService.overridePen(
        schoolId,
        {
          studentId: input.studentId,
          penNumber: input.penNumber,
          reason: input.reason,
        },
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  recordApaarConsent: principalProcedure
    .input(
      recordApaarConsentInputSchema.extend({
        schoolId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const res = await ApaarConsentService.recordApaarConsent(
        schoolId,
        input,
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  withdrawApaarConsent: principalProcedure
    .input(
      withdrawApaarConsentInputSchema.extend({
        schoolId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      if (user.role !== "PRINCIPAL") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Forbidden: Only the Principal may sign off APAAR consent withdrawal.",
        });
      }
      const res = await ApaarConsentService.withdrawApaarConsent(
        schoolId,
        {
          studentId: input.studentId,
          withdrawalReason: input.withdrawalReason,
        },
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  getAnnexure1Html: principalProcedure
    .input(
      z.object({
        studentId: z.string().uuid(),
        language: z.enum(["en", "hi", "both"]).optional(),
        schoolId: z.string().uuid().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const html = await ApaarConsentService.buildAnnexure1FormHtml(
        schoolId,
        input.studentId,
        input.language || "both",
      );
      if (!html) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Student not found." });
      }
      return { html };
    }),

  updateDemographicMatch: principalProcedure
    .input(
      updateDemographicMatchInputSchema.extend({
        schoolId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const res = await ApaarIdService.updateDemographicMatch(
        schoolId,
        input,
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  getCorrectionSlipHtml: principalProcedure
    .input(
      z.object({
        studentId: z.string().uuid(),
        schoolId: z.string().uuid().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const html = await ApaarIdService.buildDemographicCorrectionSlipHtml(
        schoolId,
        input.studentId,
      );
      if (!html) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Student not found." });
      }
      return { html };
    }),

  requestApaar: principalProcedure
    .input(
      requestApaarInputSchema.extend({
        schoolId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const res = await ApaarIdService.requestApaar(
        schoolId,
        input.studentId,
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  recordApaar: principalProcedure
    .input(
      recordApaarInputSchema.and(
        z.object({ schoolId: z.string().uuid().optional() }),
      ),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const { schoolId: _ignored, ...payload } = input;
      const res = await ApaarIdService.recordApaar(
        schoolId,
        payload,
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  overrideApaar: principalProcedure
    .input(
      overrideApaarInputSchema.extend({
        schoolId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      if (user.role !== "PRINCIPAL") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message:
            "Forbidden: Only the Principal may perform a manual APAAR ID override.",
        });
      }
      const res = await ApaarIdService.overrideApaar(
        schoolId,
        {
          studentId: input.studentId,
          apaarId: input.apaarId,
          notes: input.notes,
        },
        buildActor(user),
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success) {
        throwMappedServiceError(res.errorCode, res.error);
      }
      return res;
    }),

  exportSdmsWorkbook: principalProcedure
    .input(
      z
        .object({
          sectionId: z.string().uuid().optional(),
          academicYearId: z.string().uuid().optional(),
          schoolId: z.string().uuid().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input?.schoolId);
      const buf = await SdmsReconciliationService.exportSdmsWorkbookBuffer(
        schoolId,
        {
          ...(input?.sectionId ? { sectionId: input.sectionId } : {}),
          ...(input?.academicYearId
            ? { academicYearId: input.academicYearId }
            : {}),
        },
      );
      return {
        xlsxBase64: buf.toString("base64"),
        filename: `udise-sdms-reconciliation-${new Date().toISOString().slice(0, 10)}.xlsx`,
      };
    }),

  exportSdmsCsv: principalProcedure
    .input(
      z
        .object({
          sectionId: z.string().uuid().optional(),
          academicYearId: z.string().uuid().optional(),
          schoolId: z.string().uuid().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input?.schoolId);
      const csv = await SdmsReconciliationService.exportSdmsCsv(schoolId, {
        ...(input?.sectionId ? { sectionId: input.sectionId } : {}),
        ...(input?.academicYearId
          ? { academicYearId: input.academicYearId }
          : {}),
      });
      return { csv };
    }),

  importSdmsReconciliation: principalProcedure
    .input(
      importSdmsReconciliationInputSchema.extend({
        schoolId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input.schoolId);
      const user = ctx.session!.user!;
      const res = await SdmsReconciliationService.importSdmsReconciliation(
        schoolId,
        {
          fileType: input.fileType,
          fileContentBase64: input.fileContentBase64,
          csvText: input.csvText,
        },
        buildActor(user),
        { allowOverrideGenerated: input.allowOverrideGenerated },
        { ipAddress: ctx.ip, userAgent: ctx.userAgent },
      );
      if (!res.success && res.errorCode === "FORBIDDEN") {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: res.error || "Forbidden.",
        });
      }
      return res;
    }),

  exportIdCardsPdf: principalProcedure
    .input(
      z
        .object({
          sectionId: z.string().uuid().optional(),
          academicYearId: z.string().uuid().optional(),
          schoolId: z.string().uuid().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const schoolId = resolveIdentityTenantSchoolId(ctx, input?.schoolId);
      const res = await SdmsReconciliationService.generateIdCardsPdfBuffer(
        schoolId,
        {
          ...(input?.sectionId ? { sectionId: input.sectionId } : {}),
          ...(input?.academicYearId
            ? { academicYearId: input.academicYearId }
            : {}),
        },
      );
      if (!res) {
        throw new TRPCError({ code: "NOT_FOUND", message: "School not found." });
      }
      return res;
    }),
});
