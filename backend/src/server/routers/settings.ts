import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  createTRPCRouter,
  adminProcedure,
  principalProcedure,
} from "../trpc";
import {
  getRolesAndUserAccess,
  createRole,
  updateRole,
  assignUserRole,
  removeUserRole,
  toggleUserAccess,
  resetStaffCredentialAction,
  appointStewardAction,
  revokeStewardSeatAction,
} from "@/lib/settings/rolesStewardshipService";
import {
  getSchoolProfile,
  updateSchoolProfile,
  uploadSchoolLogoBuffer,
  setupSchool,
  getSchoolConfigurationHealthAction,
  getBoardProfilePageData,
  saveBoardProfileAction,
  saveClassBoardAction,
  getBoardSwitchPageData,
  previewBoardSwitchAction,
  executeBoardSwitchAction,
  getDataExportPageData,
  estimateExportAction,
  requestAndStartExportAction,
  approveFullExportAction,
  retryResumeExportAction,
  cancelExportJobAction,
  getExportDownloadAction,
  getExamTypesPageData,
  createExamType,
  deleteExamType,
  getGradingPageData,
  saveGradeRules,
  seedCBSERules,
  getReportCardsPageData,
  saveReportCardTemplateAction,
} from "@/lib/settings/schoolSettingsService";
import {
  createSchoolSchema,
  createAcademicYearSchema,
  schoolProfileUpdateSchema,
  boardProfileInputSchema,
  classBoardInputSchema,
  boardSwitchInputSchema,
  upsertReportCardTemplateSchema,
  type UserRole,
} from "@schoolmitra/validators";

const setupSchoolWizardSchema = createSchoolSchema.and(
  z.object({
    academicYearLabel: createAcademicYearSchema.shape.label,
    academicYearStart: createAcademicYearSchema.shape.startDate,
    academicYearEnd: createAcademicYearSchema.shape.endDate,
  }),
);

const classGroupSchema = z.enum([
  "NURSERY_UKG",
  "CLASS_1_5",
  "CLASS_6_8",
  "CLASS_9_10",
  "CLASS_11_12",
]);

function assertNotImpersonatingSuperAdminOnly(ctx: {
  session?: { user?: { role?: string; isImpersonating?: boolean } } | null;
}) {
  if (
    ctx.session?.user?.role !== "SUPER_ADMIN" ||
    ctx.session?.user?.isImpersonating
  ) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Privilege Guard: This action is restricted to platform SUPER_ADMIN.",
    });
  }
}

export const settingsRouter = createTRPCRouter({
  roles: createTRPCRouter({
    getAccess: adminProcedure.query(async () => {
      return await getRolesAndUserAccess();
    }),

    createRole: adminProcedure
      .input(
        z.object({
          name: z.string().min(1),
          displayName: z.string().min(1),
          description: z.string().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        assertNotImpersonatingSuperAdminOnly(ctx);
        return await createRole({
          name: input.name as UserRole,
          displayName: input.displayName,
          description: input.description,
        });
      }),

    updateRole: adminProcedure
      .input(
        z.object({
          roleId: z.string().uuid(),
          displayName: z.string().min(1),
          description: z.string().optional(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        assertNotImpersonatingSuperAdminOnly(ctx);
        return await updateRole(input);
      }),

    assignUserRole: adminProcedure
      .input(
        z.object({
          userId: z.string().uuid(),
          roleId: z.string().uuid(),
          reason: z.string().optional(),
        }),
      )
      .mutation(async ({ input }) => {
        const res = await assignUserRole(input);
        if (!res.success && res.message?.includes("Privilege Guard")) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: res.message,
          });
        }
        return res;
      }),

    removeUserRole: adminProcedure
      .input(
        z.object({
          userId: z.string().uuid(),
          roleId: z.string().uuid(),
          reason: z.string().optional(),
        }),
      )
      .mutation(async ({ input }) => {
        const res = await removeUserRole(input);
        if (!res.success && res.message?.includes("Privilege Guard")) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: res.message,
          });
        }
        return res;
      }),

    toggleUserAccess: adminProcedure
      .input(
        z.object({
          userId: z.string().uuid(),
          isActive: z.boolean(),
          reason: z.string(),
        }),
      )
      .mutation(async ({ input }) => {
        const res = await toggleUserAccess(input);
        if (!res.success && res.message?.includes("Privilege Guard")) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: res.message,
          });
        }
        return res;
      }),

    resetStaffCredential: adminProcedure
      .input(
        z.object({
          userId: z.string().uuid(),
          reason: z.string(),
        }),
      )
      .mutation(async ({ input }) => {
        return await resetStaffCredentialAction(input);
      }),

    appointSteward: adminProcedure
      .input(
        z.object({
          seatRole: z.enum(["PRINCIPAL", "HR_MANAGER"]),
          mode: z.enum(["PROMOTE", "CREATE"]),
          staffId: z.string().uuid().optional(),
          keepTeacherRole: z.boolean().optional(),
          firstName: z.string().optional(),
          lastName: z.string().optional(),
          email: z.string().optional(),
          mobile: z.string().optional(),
          employeeCode: z.string().optional(),
          joiningDate: z.string().optional(),
          handoverMode: z.enum(["TRANSFER", "ACTING"]).optional(),
          actingExpiresAt: z.string().optional(),
          reason: z.string(),
        }),
      )
      .mutation(async ({ input }) => {
        return await appointStewardAction(input);
      }),

    revokeStewardSeat: adminProcedure
      .input(
        z.object({
          userId: z.string().uuid(),
          seatRole: z.enum(["PRINCIPAL", "HR_MANAGER"]),
          reason: z.string(),
        }),
      )
      .mutation(async ({ input }) => {
        return await revokeStewardSeatAction(input);
      }),
  }),

  schoolSetup: createTRPCRouter({
    getProfile: principalProcedure.query(async () => {
      return await getSchoolProfile();
    }),

    updateProfile: principalProcedure
      .input(schoolProfileUpdateSchema)
      .mutation(async ({ input }) => {
        return await updateSchoolProfile(input);
      }),

    uploadLogoBase64: principalProcedure
      .input(
        z.object({
          fileBase64: z.string().min(1),
          mimeType: z.enum([
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/svg+xml",
          ]),
        }),
      )
      .mutation(async ({ input }) => {
        const buffer = Buffer.from(input.fileBase64, "base64");
        return await uploadSchoolLogoBuffer({
          buffer,
          mimeType: input.mimeType,
        });
      }),

    setupSchool: adminProcedure
      .input(setupSchoolWizardSchema)
      .mutation(async ({ input }) => {
        return await setupSchool(input);
      }),

    getConfigurationHealth: principalProcedure.query(async () => {
      return await getSchoolConfigurationHealthAction();
    }),
  }),

  boardProfile: createTRPCRouter({
    getPageData: principalProcedure.query(async () => {
      return await getBoardProfilePageData();
    }),

    saveBoardProfile: principalProcedure
      .input(boardProfileInputSchema)
      .mutation(async ({ input }) => {
        return await saveBoardProfileAction(input);
      }),

    saveClassBoard: principalProcedure
      .input(classBoardInputSchema)
      .mutation(async ({ input }) => {
        return await saveClassBoardAction(input);
      }),
  }),

  boardSwitch: createTRPCRouter({
    getPageData: principalProcedure.query(async () => {
      return await getBoardSwitchPageData();
    }),

    preview: principalProcedure
      .input(boardSwitchInputSchema)
      .mutation(async ({ input }) => {
        return await previewBoardSwitchAction(input);
      }),

    execute: principalProcedure
      .input(boardSwitchInputSchema)
      .mutation(async ({ ctx, input }) => {
        const role = ctx.session?.user?.role;
        if (
          (role !== "SUPER_ADMIN" && role !== "PRINCIPAL") ||
          ctx.session?.user?.isImpersonating
        ) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message:
              "Only PRINCIPAL or SUPER_ADMIN can execute board switches.",
          });
        }
        return await executeBoardSwitchAction(input);
      }),
  }),

  dataExport: createTRPCRouter({
    getPageData: principalProcedure.query(async () => {
      return await getDataExportPageData();
    }),

    estimate: principalProcedure
      .input(
        z.object({
          scopeYears: z.union([z.literal("ALL"), z.array(z.string())]),
        }),
      )
      .mutation(async ({ input }) => {
        return await estimateExportAction(input.scopeYears);
      }),

    requestAndStart: principalProcedure
      .input(
        z.object({
          mode: z.enum(["SAFE", "FULL"]),
          purpose: z.string().optional(),
          scopeYears: z.union([z.literal("ALL"), z.array(z.string())]),
        }),
      )
      .mutation(async ({ input }) => {
        return await requestAndStartExportAction(input);
      }),

    approveFull: principalProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        const role = ctx.session?.user?.role;
        if (
          (role !== "SUPER_ADMIN" && role !== "PRINCIPAL") ||
          ctx.session?.user?.isImpersonating
        ) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Only PRINCIPAL or SUPER_ADMIN can approve FULL exports.",
          });
        }
        return await approveFullExportAction(input.jobId);
      }),

    retryResume: principalProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .mutation(async ({ input }) => {
        return await retryResumeExportAction(input.jobId);
      }),

    cancel: principalProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .mutation(async ({ input }) => {
        return await cancelExportJobAction(input.jobId);
      }),

    getDownloadUrl: principalProcedure
      .input(z.object({ jobId: z.string().uuid() }))
      .query(async ({ input }) => {
        return await getExportDownloadAction(input.jobId);
      }),
  }),

  examTypes: createTRPCRouter({
    list: principalProcedure.query(async () => {
      return await getExamTypesPageData();
    }),

    create: principalProcedure
      .input(
        z.object({
          name: z.string().min(2),
          code: z.string().min(1),
          examType: z.enum(["UNIT_TEST", "HALF_YEARLY", "ANNUAL", "PRE_BOARD"]),
          weightagePercent: z.number().min(0).max(100),
        }),
      )
      .mutation(async ({ input }) => {
        return await createExamType(input);
      }),

    delete: principalProcedure
      .input(z.object({ id: z.string().uuid() }))
      .mutation(async ({ input }) => {
        return await deleteExamType(input.id);
      }),
  }),

  grading: createTRPCRouter({
    getPageData: principalProcedure.query(async () => {
      return await getGradingPageData();
    }),

    save: principalProcedure
      .input(
        z.object({
          classGroup: classGroupSchema,
          rules: z.array(
            z.object({
              minPercent: z.number().min(0).max(100),
              maxPercent: z.number().min(0).max(100),
              grade: z.string().min(1),
              gradePoint: z.number().min(0).max(10),
              description: z.string().optional(),
            }),
          ),
        }),
      )
      .mutation(async ({ input }) => {
        return await saveGradeRules(input);
      }),

    seedCBSE: principalProcedure
      .input(z.object({ classGroup: classGroupSchema }))
      .mutation(async ({ input }) => {
        return await seedCBSERules(input);
      }),
  }),

  reportCards: createTRPCRouter({
    getPageData: principalProcedure.query(async () => {
      return await getReportCardsPageData();
    }),

    save: principalProcedure
      .input(upsertReportCardTemplateSchema)
      .mutation(async ({ input }) => {
        return await saveReportCardTemplateAction(input);
      }),
  }),
});
