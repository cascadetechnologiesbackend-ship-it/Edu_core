import {
  createTRPCRouter,
  protectedProcedure,
  examCoordinatorProcedure,
  principalProcedure,
  withRole,
} from "../trpc";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { db } from "@schoolmitra/database";
import { hallTicketJobs, students } from "@schoolmitra/database/schema";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  allocateSeatingSchema,
  proposeAllocationSchema,
  getSeatingGridSchema,
  recordAttendanceCondonationSchema,
  startBulkHallTicketJobSchema,
  uuidSchema,
} from "@schoolmitra/validators";
import {
  proposeAllocation,
  allocateSeating,
  publishSeating,
  getSeatingGrid,
  SeatingError,
} from "@/lib/examSeatingEngine";
import {
  evaluateHallTicketEligibilityBatch,
  recordAttendanceCondonation,
  HallTicketEligibilityError,
} from "@/lib/hallTicketEligibility";
import {
  detectAndRecoverStuckHallTicketJobs,
  getHallTicketZipPresignedUrl,
} from "@/lib/bulkGenerationEngine";
import { dispatchBulkHallTicketJob } from "@/workers/hallTicketWorker";
import {
  requireExamPermission,
  hasExamPermission,
  ExamAuthorizationError,
} from "@/lib/examPermissions";
import {
  verifyExamOwnership,
  verifyScheduleOwnership,
  verifyClassOwnership,
  verifyStudentOwnership,
} from "@/lib/examIsolation";
import { withTenant } from "@/lib/tenant";

function resolveContext(ctx: { session: any }) {
  const user = ctx.session?.user;
  if (!user?.id || !user?.schoolId) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Authenticated school context required.",
    });
  }
  return {
    userId: String(user.id),
    schoolId: String(user.schoolId),
    role: String(user.role),
    email: user.email ? String(user.email) : null,
  };
}

function mapEngineError(err: unknown): never {
  if (err instanceof TRPCError) throw err;
  if (err instanceof ExamAuthorizationError) {
    throw new TRPCError({ code: "FORBIDDEN", message: err.message });
  }
  if (err instanceof SeatingError) {
    const code =
      err.code === "EXAM_NOT_FOUND" ||
      err.code === "SCHEDULE_NOT_FOUND" ||
      err.code === "SEATING_NOT_FOUND"
        ? "NOT_FOUND"
        : err.code === "SEATING_ROOM_CONFLICT" ||
            err.code === "PUBLISHED_SEATING_EXISTS"
          ? "CONFLICT"
          : err.code === "INSUFFICIENT_ACCESSIBLE_CAPACITY" ||
              err.code === "ROOM_CAPACITY_EXCEEDED" ||
              err.code === "SEATING_NOT_PUBLISHED"
            ? "PRECONDITION_FAILED"
            : "BAD_REQUEST";
    throw new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof HallTicketEligibilityError) {
    const code =
      err.code === "PRINCIPAL_ONLY_CONDONATION"
        ? "FORBIDDEN"
        : err.code === "EXAM_NOT_FOUND" || err.code === "STUDENT_NOT_FOUND"
          ? "NOT_FOUND"
          : "PRECONDITION_FAILED";
    throw new TRPCError({ code, message: err.message, cause: err });
  }
  throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: err instanceof Error ? err.message : "Exam seating operation failed.",
  });
}

export const seatingRouter = createTRPCRouter({
  proposeAllocation: examCoordinatorProcedure
    .input(proposeAllocationSchema)
    .query(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);
        requireExamPermission(actor, "exam.seating.view");

        const [examCheck, schedCheck] = await Promise.all([
          verifyExamOwnership(actor.schoolId, input.examId, actor, "proposeAllocation"),
          verifyScheduleOwnership(actor.schoolId, input.scheduleId, actor, "proposeAllocation"),
        ]);
        if (!examCheck.success) {
          throw new TRPCError({ code: "FORBIDDEN", message: examCheck.message || "Exam access denied." });
        }
        if (!schedCheck.success) {
          throw new TRPCError({ code: "FORBIDDEN", message: schedCheck.message || "Schedule access denied." });
        }

        return await proposeAllocation({
          schoolId: actor.schoolId,
          examId: input.examId,
          scheduleId: input.scheduleId,
        });
      } catch (err) {
        mapEngineError(err);
      }
    }),

  allocate: examCoordinatorProcedure
    .input(allocateSeatingSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);
        requireExamPermission(actor, "exam.seating.manage");

        const [examCheck, schedCheck] = await Promise.all([
          verifyExamOwnership(actor.schoolId, input.examId, actor, "allocateSeating"),
          verifyScheduleOwnership(actor.schoolId, input.scheduleId, actor, "allocateSeating"),
        ]);
        if (!examCheck.success) {
          throw new TRPCError({ code: "FORBIDDEN", message: examCheck.message || "Exam access denied." });
        }
        if (!schedCheck.success) {
          throw new TRPCError({ code: "FORBIDDEN", message: schedCheck.message || "Schedule access denied." });
        }

        return await allocateSeating({
          schoolId: actor.schoolId,
          examId: input.examId,
          scheduleId: input.scheduleId,
          roomAssignments: input.roomAssignments,
          strategy: input.strategy,
          excludeHeldStudents: input.excludeHeldStudents,
          confirmRegenerate: false,
          actor,
        });
      } catch (err) {
        mapEngineError(err);
      }
    }),

  regenerate: examCoordinatorProcedure
    .input(allocateSeatingSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);
        requireExamPermission(actor, "exam.seating.manage");

        const [examCheck, schedCheck] = await Promise.all([
          verifyExamOwnership(actor.schoolId, input.examId, actor, "regenerateSeating"),
          verifyScheduleOwnership(actor.schoolId, input.scheduleId, actor, "regenerateSeating"),
        ]);
        if (!examCheck.success) {
          throw new TRPCError({ code: "FORBIDDEN", message: examCheck.message || "Exam access denied." });
        }
        if (!schedCheck.success) {
          throw new TRPCError({ code: "FORBIDDEN", message: schedCheck.message || "Schedule access denied." });
        }

        return await allocateSeating({
          schoolId: actor.schoolId,
          examId: input.examId,
          scheduleId: input.scheduleId,
          roomAssignments: input.roomAssignments,
          strategy: input.strategy,
          excludeHeldStudents: input.excludeHeldStudents,
          confirmRegenerate: true,
          actor,
        });
      } catch (err) {
        mapEngineError(err);
      }
    }),

  publish: examCoordinatorProcedure
    .input(z.object({ examId: uuidSchema, scheduleId: uuidSchema }))
    .mutation(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);
        requireExamPermission(actor, "exam.seating.manage");

        const [examCheck, schedCheck] = await Promise.all([
          verifyExamOwnership(actor.schoolId, input.examId, actor, "publishSeating"),
          verifyScheduleOwnership(actor.schoolId, input.scheduleId, actor, "publishSeating"),
        ]);
        if (!examCheck.success) {
          throw new TRPCError({ code: "FORBIDDEN", message: examCheck.message || "Exam access denied." });
        }
        if (!schedCheck.success) {
          throw new TRPCError({ code: "FORBIDDEN", message: schedCheck.message || "Schedule access denied." });
        }

        return await publishSeating({
          schoolId: actor.schoolId,
          examId: input.examId,
          scheduleId: input.scheduleId,
          actor,
        });
      } catch (err) {
        mapEngineError(err);
      }
    }),

  getSeatingGrid: protectedProcedure
    .use(
      withRole([
        "SUPER_ADMIN",
        "SCHOOL_ADMIN",
        "PRINCIPAL",
        "EXAM_COORDINATOR",
        "TEACHER",
      ]),
    )
    .input(getSeatingGridSchema)
    .query(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);
        const isTeacher = actor.role === "TEACHER";
        if (!isTeacher) {
          requireExamPermission(actor, "exam.seating.view");
        }

        const schedCheck = await verifyScheduleOwnership(
          actor.schoolId,
          input.scheduleId,
          actor,
          "getSeatingGrid",
        );
        if (!schedCheck.success) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: schedCheck.message || "Schedule access denied.",
          });
        }

        return await getSeatingGrid({
          schoolId: actor.schoolId,
          scheduleId: input.scheduleId,
          roomId: input.roomId,
          mode: input.mode,
          publishedOnly: isTeacher,
        });
      } catch (err) {
        mapEngineError(err);
      }
    }),

  evaluateEligibility: protectedProcedure
    .use(
      withRole([
        "SUPER_ADMIN",
        "SCHOOL_ADMIN",
        "PRINCIPAL",
        "EXAM_COORDINATOR",
        "ACCOUNTANT",
      ]),
    )
    .input(
      z.object({
        examId: uuidSchema,
        classId: uuidSchema.optional(),
        studentIds: z.array(uuidSchema).max(500).optional(),
        persistHolds: z.boolean().optional().default(false),
        asOfDate: z.string().date().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);
        const needManage = Boolean(input.persistHolds);
        requireExamPermission(
          actor,
          needManage ? "exam.admit_card.manage" : "exam.admit_card.view",
        );

        const examCheck = await verifyExamOwnership(
          actor.schoolId,
          input.examId,
          actor,
          "evaluateEligibility",
        );
        if (!examCheck.success) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: examCheck.message || "Exam access denied.",
          });
        }

        let targetStudentIds = input.studentIds ?? [];
        if (targetStudentIds.length === 0 && input.classId) {
          const classCheck = await verifyClassOwnership(
            actor.schoolId,
            input.classId,
            actor,
            "evaluateEligibility",
          );
          if (!classCheck.success) {
            throw new TRPCError({
              code: "FORBIDDEN",
              message: classCheck.message || "Class access denied.",
            });
          }

          const classStudents = await withTenant(actor.schoolId, async (tx) => {
            return await tx.query.students.findMany({
              where: and(
                eq(students.schoolId, actor.schoolId),
                eq(students.currentClassId, input.classId!),
                eq(students.isActive, true),
                isNull(students.deletedAt),
              ),
              columns: { id: true },
            });
          });
          targetStudentIds = classStudents.map((s) => s.id);
        }

        const resultMap = await evaluateHallTicketEligibilityBatch(
          actor.schoolId,
          input.examId,
          targetStudentIds,
          {
            persistHolds: input.persistHolds,
            actorUserId: actor.userId,
            asOfDate: input.asOfDate,
          },
        );

        return Array.from(resultMap.values());
      } catch (err) {
        mapEngineError(err);
      }
    }),

  recordAttendanceCondonation: principalProcedure
    .input(recordAttendanceCondonationSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);

        const [examCheck, studentCheck] = await Promise.all([
          verifyExamOwnership(
            actor.schoolId,
            input.examId,
            actor,
            "recordAttendanceCondonation",
          ),
          verifyStudentOwnership(
            actor.schoolId,
            input.studentId,
            actor,
            "recordAttendanceCondonation",
          ),
        ]);
        if (!examCheck.success) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: examCheck.message || "Exam access denied.",
          });
        }
        if (!studentCheck.success) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: studentCheck.message || "Student access denied.",
          });
        }

        return await recordAttendanceCondonation({
          schoolId: actor.schoolId,
          examId: input.examId,
          studentId: input.studentId,
          condonationStatus: input.condonationStatus,
          condonationRef: input.condonationRef,
          condonationReason: input.condonationReason,
          actor,
        });
      } catch (err) {
        mapEngineError(err);
      }
    }),

  startBulkHallTicketJob: protectedProcedure
    .use(
      withRole([
        "SUPER_ADMIN",
        "SCHOOL_ADMIN",
        "PRINCIPAL",
        "EXAM_COORDINATOR",
        "ACCOUNTANT",
      ]),
    )
    .input(startBulkHallTicketJobSchema)
    .mutation(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);
        requireExamPermission(actor, "exam.admit_card.manage");

        const [examCheck, classCheck] = await Promise.all([
          verifyExamOwnership(actor.schoolId, input.examId, actor, "startBulkHallTicketJob"),
          verifyClassOwnership(actor.schoolId, input.classId, actor, "startBulkHallTicketJob"),
        ]);
        if (!examCheck.success || !classCheck.success) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: examCheck.message || classCheck.message || "Access denied.",
          });
        }

        const created = await withTenant(actor.schoolId, async (tx) => {
          const [row] = await tx
            .insert(hallTicketJobs)
            .values({
              schoolId: actor.schoolId,
              examId: input.examId,
              classId: input.classId,
              status: "QUEUED",
              requestedById: actor.userId,
            })
            .returning();
          return row!;
        });

        await dispatchBulkHallTicketJob({
          jobId: created.id,
          schoolId: actor.schoolId,
          examId: input.examId,
          classId: input.classId,
        });

        return created;
      } catch (err) {
        mapEngineError(err);
      }
    }),

  getJobStatus: protectedProcedure
    .use(
      withRole([
        "SUPER_ADMIN",
        "SCHOOL_ADMIN",
        "PRINCIPAL",
        "EXAM_COORDINATOR",
        "ACCOUNTANT",
      ]),
    )
    .input(z.object({ jobId: uuidSchema }))
    .query(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);
        requireExamPermission(actor, "exam.admit_card.view");
        await detectAndRecoverStuckHallTicketJobs({ schoolId: actor.schoolId });

        const job = await withTenant(actor.schoolId, async (tx) => {
          return await tx.query.hallTicketJobs.findFirst({
            where: and(
              eq(hallTicketJobs.id, input.jobId),
              eq(hallTicketJobs.schoolId, actor.schoolId),
            ),
          });
        });

        if (!job) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Hall ticket job not found." });
        }
        return job;
      } catch (err) {
        mapEngineError(err);
      }
    }),

  getZipUrl: protectedProcedure
    .use(
      withRole([
        "SUPER_ADMIN",
        "SCHOOL_ADMIN",
        "PRINCIPAL",
        "EXAM_COORDINATOR",
        "ACCOUNTANT",
      ]),
    )
    .input(z.object({ jobId: uuidSchema }))
    .query(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);
        requireExamPermission(actor, "exam.admit_card.view");
        const url = await getHallTicketZipPresignedUrl(
          input.jobId,
          actor.schoolId,
          3600,
        );
        return { url, expiresInSeconds: 3600 };
      } catch (err) {
        mapEngineError(err);
      }
    }),

  retryFailedRows: protectedProcedure
    .use(
      withRole([
        "SUPER_ADMIN",
        "SCHOOL_ADMIN",
        "PRINCIPAL",
        "EXAM_COORDINATOR",
        "ACCOUNTANT",
      ]),
    )
    .input(z.object({ jobId: uuidSchema }))
    .mutation(async ({ ctx, input }) => {
      try {
        const actor = resolveContext(ctx);
        requireExamPermission(actor, "exam.admit_card.manage");
        const job = await withTenant(actor.schoolId, async (tx) => {
          return await tx.query.hallTicketJobs.findFirst({
            where: and(
              eq(hallTicketJobs.id, input.jobId),
              eq(hallTicketJobs.schoolId, actor.schoolId),
            ),
          });
        });
        if (!job) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Hall ticket job not found." });
        }

        await dispatchBulkHallTicketJob({
          jobId: job.id,
          schoolId: actor.schoolId,
          examId: job.examId,
          classId: job.classId,
          retryFailedOnly: true,
        });

        return { dispatched: true, jobId: job.id };
      } catch (err) {
        mapEngineError(err);
      }
    }),
});
