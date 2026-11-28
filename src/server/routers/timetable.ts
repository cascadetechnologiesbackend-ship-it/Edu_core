import { createTRPCRouter, protectedProcedure } from "../trpc";
import { TRPCError } from "@trpc/server";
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
  getTimetableRunStatus,
  getTimetableDraftGrid,
  publishTimetableRun,
  getFreeTeachers,
  getTeacherWeeklyTimetable,
} from "@/lib/timetableGenerator";
import { dispatchTimetableGenerationJob } from "../../workers/timetableGenerationWorker";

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
    email: (ctx.session.user.email as string) || "system@schoolmitra.internal",
    role: ctx.session.user.role as string,
  };
}

function mapError(err: unknown): never {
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
      // Adjustment #4: Allow PRINCIPAL alongside SCHOOL_ADMIN and SUPER_ADMIN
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
});
