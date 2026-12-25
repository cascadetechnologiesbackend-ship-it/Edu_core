import { createTRPCRouter, protectedProcedure } from "../trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  saveTimetableConfigSchema,
  startGenerationSchema,
  getRunStatusSchema,
  getDraftGridSchema,
  publishTimetableRunSchema,
  getFreeTeachersSchema,
  getMyTimetableSchema,
} from "@schoolmitra/validators";
import {
  saveTimetableConfig,
  createTimetableRunRow,
  generateTimetable,
  getTimetableRunStatus,
  getTimetableDraftGrid,
  publishTimetableRun,
  getFreeTeachers,
  getTeacherWeeklyTimetable,
} from "@/lib/timetableGenerator";
import { dispatchTimetableGenerationJob } from "../../workers/timetableGenerationWorker";
import {
  getBellSchedulePageData,
  getBellScheduleWithMeta,
  getBellSchedule,
  saveBellSchedulePeriod,
  saveBellScheduleCascade,
  retimeInstructionalPeriods,
  applyBellScheduleToWing,
  resetBellScheduleToDefault,
  cloneWeekdayToSaturday,
  deleteBellSchedulePeriod,
  getSectionTimetable,
  saveTimetablePeriod,
  deleteTimetablePeriod,
  getSubstitutionsForDate,
  createSubstitution,
  updateSubstitutionStatus,
  getPendingSubstitutions,
  getPendingSubstitutionsCount,
  copyMondayToAllDays,
  copyTimetableToSection,
  clearSectionTimetable,
  generateSectionTimetablePreview,
  commitSectionTimetable,
  getTeacherLeaveStatusForDate,
  getSubstitutionsWorkbenchPageData,
  getTimetableGeneratorPageData,
  getCompareTimetablePageData,
} from "@/lib/timetable/timetableOperationsService";
import {
  getTimetablesHubPageDataForActor,
  getTeacherWeeklyOverviewForSchool,
} from "@/lib/timetable/timetablesHubService";

function getSchoolId(ctx: any): string {
  const schoolId = ctx.session?.user?.schoolId;
  if (!schoolId) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Missing school context" });
  }
  return schoolId;
}

function getActor(ctx: any) {
  return {
    userId: ctx.session.user.id as string,
    schoolId: getSchoolId(ctx),
    email: (ctx.session.user.email as string) || "system@schoolmitra.internal",
    role: ctx.session.user.role as string,
  };
}

function mapError(err: unknown): never {
  if (err instanceof TRPCError) throw err;
  const msg = err instanceof Error ? err.message : "Operation failed";
  if (msg.startsWith("FORBIDDEN")) {
    throw new TRPCError({ code: "FORBIDDEN", message: msg });
  }
  if (msg.startsWith("NOT_FOUND")) {
    throw new TRPCError({ code: "NOT_FOUND", message: msg });
  }
  if (msg.startsWith("CONFLICT")) {
    throw new TRPCError({ code: "CONFLICT", message: msg });
  }
  throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: msg });
}

const ADMIN_ROLES = new Set(["SCHOOL_ADMIN", "PRINCIPAL", "SUPER_ADMIN"]);
const TEACHER_OR_ADMIN_ROLES = new Set([
  "TEACHER",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "SUPER_ADMIN",
]);

const bellPeriodTypeEnum = z.enum([
  "REGULAR",
  "ASSEMBLY",
  "BREAK",
  "LUNCH",
  "LAB",
  "PT",
  "LIBRARY",
  "FREE",
  "ZERO_PERIOD",
  "SNACK_BREAK",
  "REMEDIAL",
  "PREP",
  "ACTIVITY",
  "EVENING_GAMES",
]);

const dayOfWeekEnum = z.enum([
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
]);

export const timetableRouter = createTRPCRouter({
  saveConfig: protectedProcedure
    .input(saveTimetableConfigSchema)
    .mutation(async ({ ctx, input }) => {
      if (!ADMIN_ROLES.has(ctx.session.user.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      try {
        return await saveTimetableConfig(getSchoolId(ctx), input, getActor(ctx));
      } catch (err) {
        mapError(err);
      }
    }),

  startGeneration: protectedProcedure
    .input(startGenerationSchema)
    .mutation(async ({ ctx, input }) => {
      if (!ADMIN_ROLES.has(ctx.session.user.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      try {
        const schoolId = getSchoolId(ctx);
        const run = await createTimetableRunRow(schoolId, input.configId);
        const dispatch = await dispatchTimetableGenerationJob({
          runId: run.id,
          schoolId,
          configId: input.configId,
        });
        return { runId: run.id, mode: dispatch.mode, status: run.status };
      } catch (err) {
        mapError(err);
      }
    }),

  runGenerationSync: protectedProcedure
    .input(startGenerationSchema)
    .mutation(async ({ ctx, input }) => {
      if (!ADMIN_ROLES.has(ctx.session.user.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      try {
        const schoolId = getSchoolId(ctx);
        const run = await createTimetableRunRow(schoolId, input.configId);
        const result = await generateTimetable(schoolId, input.configId, run.id);
        return {
          success: true as const,
          runId: result.run?.id || run.id,
          status: result.run?.status || "DRAFT_READY",
          qualityScore: result.output.qualityScore,
          totalRequiredSlots: result.output.totalRequiredSlots,
          totalPlacedSlots: result.output.totalPlacedSlots,
          unplacedConflicts: result.output.unplacedConflicts,
          diagnostics: result.output.diagnostics,
        };
      } catch (err) {
        mapError(err);
      }
    }),

  getRunDetails: protectedProcedure
    .input(z.object({ runId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      if (!ADMIN_ROLES.has(ctx.session.user.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      try {
        const schoolId = getSchoolId(ctx);
        const [status, grid] = await Promise.all([
          getTimetableRunStatus(schoolId, input.runId),
          getTimetableDraftGrid(schoolId, input.runId),
        ]);
        return { success: true as const, status, grid };
      } catch (err) {
        mapError(err);
      }
    }),

  getRunStatus: protectedProcedure
    .input(getRunStatusSchema)
    .query(async ({ ctx, input }) => {
      if (!ADMIN_ROLES.has(ctx.session.user.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      try {
        return await getTimetableRunStatus(getSchoolId(ctx), input.runId);
      } catch (err) {
        mapError(err);
      }
    }),

  getDraftGrid: protectedProcedure
    .input(getDraftGridSchema)
    .query(async ({ ctx, input }) => {
      if (!ADMIN_ROLES.has(ctx.session.user.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      try {
        return await getTimetableDraftGrid(
          getSchoolId(ctx),
          input.runId,
          input.sectionId,
        );
      } catch (err) {
        mapError(err);
      }
    }),

  publishRun: protectedProcedure
    .input(publishTimetableRunSchema)
    .mutation(async ({ ctx, input }) => {
      if (!ADMIN_ROLES.has(ctx.session.user.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      try {
        return await publishTimetableRun(
          getSchoolId(ctx),
          input.runId,
          getActor(ctx),
          { sectionIds: input.sectionIds },
        );
      } catch (err) {
        mapError(err);
      }
    }),

  getFreeTeachers: protectedProcedure
    .input(getFreeTeachersSchema)
    .query(async ({ ctx, input }) => {
      if (!ADMIN_ROLES.has(ctx.session.user.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      try {
        return await getFreeTeachers(
          getSchoolId(ctx),
          input.date,
          input.periodNumber,
        );
      } catch (err) {
        mapError(err);
      }
    }),

  getMyTimetable: protectedProcedure
    .input(getMyTimetableSchema)
    .query(async ({ ctx, input }) => {
      if (!TEACHER_OR_ADMIN_ROLES.has(ctx.session.user.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      try {
        return await getTeacherWeeklyTimetable(
          getSchoolId(ctx),
          ctx.session.user.id,
          input.date,
        );
      } catch (err) {
        mapError(err);
      }
    }),

  // ─── Page Data Loaders ──────────────────────────────────────────────────────
  getGeneratorPageData: protectedProcedure.query(async ({ ctx }) => {
    if (!ADMIN_ROLES.has(ctx.session.user.role)) {
      throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
    }
    return await getTimetableGeneratorPageData(getSchoolId(ctx));
  }),

  getComparePageData: protectedProcedure
    .input(z.object({ runId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      if (!ADMIN_ROLES.has(ctx.session.user.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
      }
      return await getCompareTimetablePageData(getSchoolId(ctx), input.runId);
    }),

  getBellSchedulePageData: protectedProcedure
    .input(
      z
        .object({
          classId: z.string().optional(),
          dayPattern: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return await getBellSchedulePageData(getSchoolId(ctx), input);
    }),

  getSubstitutionsPageData: protectedProcedure.query(async ({ ctx }) => {
    return await getSubstitutionsWorkbenchPageData(getActor(ctx));
  }),

  // ─── Bell Schedule Procedures ───────────────────────────────────────────────
  getBellScheduleWithMeta: protectedProcedure
    .input(
      z
        .object({
          classId: z.string().uuid().nullable().optional(),
          dayPattern: z.enum(["WEEKDAY", "SATURDAY"]).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return await getBellScheduleWithMeta(getSchoolId(ctx), input);
    }),

  getBellSchedule: protectedProcedure
    .input(
      z
        .object({
          classId: z.string().uuid().nullable().optional(),
          dayPattern: z.enum(["WEEKDAY", "SATURDAY"]).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      return await getBellSchedule(getSchoolId(ctx), input);
    }),

  saveBellSchedulePeriod: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        classId: z.string().uuid().nullable().optional(),
        dayPattern: z.enum(["WEEKDAY", "SATURDAY"]).optional(),
        periodNumber: z.number().int(),
        name: z.string().min(1),
        startTime: z.string(),
        endTime: z.string(),
        periodType: bellPeriodTypeEnum,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await saveBellSchedulePeriod(getActor(ctx), input);
    }),

  saveBellScheduleCascade: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        classId: z.string().uuid().nullable().optional(),
        dayPattern: z.enum(["WEEKDAY", "SATURDAY"]).optional(),
        periodNumber: z.number().int(),
        name: z.string().min(1),
        startTime: z.string(),
        endTime: z.string(),
        periodType: bellPeriodTypeEnum,
        autoShiftSubsequent: z.boolean(),
        forceSync: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await saveBellScheduleCascade(getActor(ctx), input);
    }),

  retimeInstructionalPeriods: protectedProcedure
    .input(
      z.object({
        classId: z.string().uuid().nullable(),
        targetClassIds: z.array(z.string().uuid()).optional(),
        dayPattern: z.enum(["WEEKDAY", "SATURDAY"]),
        periodType: z
          .union([bellPeriodTypeEnum, z.literal("ALL_INSTRUCTIONAL")])
          .optional(),
        targetMinutes: z.number().int(),
        forceSync: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await retimeInstructionalPeriods(getActor(ctx), input);
    }),

  applyBellScheduleToWing: protectedProcedure
    .input(
      z.object({
        sourceClassId: z.string().uuid(),
        targetClassIds: z.array(z.string().uuid()),
        dayPattern: z.enum(["WEEKDAY", "SATURDAY"]),
        forceSync: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await applyBellScheduleToWing(getActor(ctx), input);
    }),

  resetBellScheduleToDefault: protectedProcedure
    .input(
      z.object({
        classId: z.string().uuid().nullable(),
        dayPattern: z.enum(["WEEKDAY", "SATURDAY"]),
        profile: z
          .enum([
            "STANDARD_DAY",
            "EXTENDED_DAY",
            "MORNING_SHIFT",
            "AFTERNOON_SHIFT",
          ])
          .optional(),
        forceSync: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await resetBellScheduleToDefault(getActor(ctx), input);
    }),

  cloneWeekdayToSaturday: protectedProcedure
    .input(
      z.object({
        classId: z.string().uuid().nullable(),
        forceSync: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await cloneWeekdayToSaturday(getActor(ctx), input);
    }),

  deleteBellSchedulePeriod: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      return await deleteBellSchedulePeriod(getActor(ctx), input.id);
    }),

  // ─── Section Timetable & Preview/Commit ─────────────────────────────────────
  getSectionTimetable: protectedProcedure
    .input(z.object({ sectionId: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      return await getSectionTimetable(getSchoolId(ctx), input.sectionId);
    }),

  saveTimetablePeriod: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        sectionId: z.string().uuid(),
        dayOfWeek: dayOfWeekEnum,
        periodNumber: z.number().int(),
        startTime: z.string(),
        endTime: z.string(),
        periodType: z.enum([
          "REGULAR",
          "ASSEMBLY",
          "BREAK",
          "LUNCH",
          "LAB",
          "PT",
          "LIBRARY",
          "FREE",
        ]),
        subjectId: z.string().uuid().nullable().optional(),
        teacherId: z.string().uuid().nullable().optional(),
        roomId: z.string().uuid().nullable().optional(),
        roomNumber: z.string().nullable().optional(),
        isManualOverride: z.boolean().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await saveTimetablePeriod(getActor(ctx), input);
    }),

  deleteTimetablePeriod: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      return await deleteTimetablePeriod(getActor(ctx), input.id);
    }),

  copyMondayToAllDays: protectedProcedure
    .input(z.object({ sectionId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      return await copyMondayToAllDays(getActor(ctx), input.sectionId);
    }),

  copyTimetableToSection: protectedProcedure
    .input(
      z.object({
        sourceSectionId: z.string().uuid(),
        targetSectionId: z.string().uuid(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await copyTimetableToSection(
        getActor(ctx),
        input.sourceSectionId,
        input.targetSectionId,
      );
    }),

  clearSectionTimetable: protectedProcedure
    .input(z.object({ sectionId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      return await clearSectionTimetable(getActor(ctx), input.sectionId);
    }),

  generateSectionTimetablePreview: protectedProcedure
    .input(z.object({ sectionId: z.string().uuid() }))
    .mutation(async ({ ctx, input }) => {
      return await generateSectionTimetablePreview(
        getActor(ctx),
        input.sectionId,
      );
    }),

  commitSectionTimetable: protectedProcedure
    .input(
      z.object({
        sectionId: z.string().uuid(),
        slots: z.array(
          z.object({
            dayOfWeek: z.number().int().min(1).max(6),
            periodNumber: z.number().int(),
            subjectId: z.string(),
            subjectName: z.string(),
            teacherId: z.string().optional(),
            roomId: z.string().optional(),
            isManualOverride: z.boolean().optional(),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await commitSectionTimetable(
        getActor(ctx),
        input.sectionId,
        input.slots,
      );
    }),

  // ─── Substitutions & Teacher Leave ──────────────────────────────────────────
  getSubstitutionsForDate: protectedProcedure
    .input(
      z.object({
        date: z.string(),
        sectionId: z.string().uuid().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      return await getSubstitutionsForDate(
        getSchoolId(ctx),
        input.date,
        input.sectionId,
      );
    }),

  createSubstitution: protectedProcedure
    .input(
      z.object({
        date: z.string(),
        timetablePeriodId: z.string().uuid(),
        sectionId: z.string().uuid(),
        originalTeacherId: z.string().uuid(),
        substituteTeacherId: z.string().uuid().nullable().optional(),
        subjectId: z.string().uuid().nullable().optional(),
        reason: z.string().nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await createSubstitution(getActor(ctx), input);
    }),

  updateSubstitutionStatus: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        status: z.enum(["PENDING", "CONFIRMED", "CANCELLED"]),
        substituteTeacherId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await updateSubstitutionStatus(
        getActor(ctx),
        input.id,
        input.status,
        input.substituteTeacherId,
      );
    }),

  getPendingSubstitutions: protectedProcedure.query(async ({ ctx }) => {
    return await getPendingSubstitutions(getSchoolId(ctx));
  }),

  getPendingSubstitutionsCount: protectedProcedure.query(async ({ ctx }) => {
    return await getPendingSubstitutionsCount(getSchoolId(ctx));
  }),

  getTeacherLeaveStatusForDate: protectedProcedure
    .input(z.object({ dateStr: z.string().optional() }).optional())
    .query(async ({ ctx, input }) => {
      return await getTeacherLeaveStatusForDate(
        getSchoolId(ctx),
        input?.dateStr,
      );
    }),

  getHubPageData: protectedProcedure.query(async ({ ctx }) => {
    const actor = getActor(ctx);
    return await getTimetablesHubPageDataForActor(actor);
  }),

  getTeacherWeeklyOverview: protectedProcedure
    .input(z.object({ academicYearId: z.string().uuid().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const actor = getActor(ctx);
      return await getTeacherWeeklyOverviewForSchool(
        actor.schoolId,
        actor.role,
        input?.academicYearId,
      );
    }),
});
