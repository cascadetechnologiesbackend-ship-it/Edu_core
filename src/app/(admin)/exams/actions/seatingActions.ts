"use server";

import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  requireExamPermission,
  canCondoneExamAttendance,
  ExamAuthorizationError,
} from "@/lib/examPermissions";
import {
  verifyExamOwnership,
  verifyScheduleOwnership,
  verifyClassOwnership,
  verifyStudentOwnership,
} from "@/lib/examIsolation";
import {
  proposeAllocation,
  allocateSeating,
  publishSeating,
  getSeatingGrid,
  SeatingError,
  type RoomAssignmentInput,
  type SeatingStrategyOptions,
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
import { withTenant } from "@/db";
import { hallTicketJobs, students } from "@/db/schema";
import { and, desc, eq, isNull } from "drizzle-orm";

const EXAM_STAFF_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
] as const;

const ADMIT_CARD_STAFF_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
  "ACCOUNTANT",
] as const;

function handleActionError(label: string, err: unknown) {
  const traceId = crypto.randomUUID();
  if (
    err instanceof ExamAuthorizationError ||
    err instanceof SeatingError ||
    err instanceof HallTicketEligibilityError
  ) {
    return {
      success: false as const,
      errorCode: err instanceof ExamAuthorizationError ? "FORBIDDEN" : err.code,
      message: err.message,
      traceId,
    };
  }
  console.error(`[${label}] traceId=${traceId}`, err);
  return {
    success: false as const,
    errorCode: "INTERNAL_ERROR",
    message: `Unable to complete operation (Ref: ${traceId.slice(0, 8)}).`,
    traceId,
  };
}

export async function proposeSeatingAction(input: {
  examId: string;
  scheduleId: string;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx, "exam.seating.view");
    const school = await requireSchool(ctx);

    const [ex, sc] = await Promise.all([
      verifyExamOwnership(school.id, input.examId, ctx, "proposeSeatingAction"),
      verifyScheduleOwnership(
        school.id,
        input.scheduleId,
        ctx,
        "proposeSeatingAction",
      ),
    ]);
    if (!ex.success || !sc.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || sc.message || "Access denied.",
      };
    }

    const proposal = await proposeAllocation({
      schoolId: school.id,
      examId: input.examId,
      scheduleId: input.scheduleId,
    });
    return { success: true as const, data: proposal };
  } catch (err) {
    return handleActionError("proposeSeatingAction", err);
  }
}

export async function allocateSeatingAction(input: {
  examId: string;
  scheduleId: string;
  roomAssignments: RoomAssignmentInput[];
  strategy?: SeatingStrategyOptions;
  excludeHeldStudents?: boolean;
  confirmRegenerate?: boolean;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx, "exam.seating.manage");
    const school = await requireSchool(ctx);

    const [ex, sc] = await Promise.all([
      verifyExamOwnership(school.id, input.examId, ctx, "allocateSeatingAction"),
      verifyScheduleOwnership(
        school.id,
        input.scheduleId,
        ctx,
        "allocateSeatingAction",
      ),
    ]);
    if (!ex.success || !sc.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || sc.message || "Access denied.",
      };
    }

    const result = await allocateSeating({
      schoolId: school.id,
      examId: input.examId,
      scheduleId: input.scheduleId,
      roomAssignments: input.roomAssignments,
      strategy: input.strategy,
      excludeHeldStudents: input.excludeHeldStudents,
      confirmRegenerate: Boolean(input.confirmRegenerate),
      actor: {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
    });

    revalidatePath(`/exams/${input.examId}/seating`);
    revalidatePath(`/exams/${input.examId}/seating/grid/${input.scheduleId}`);
    return { success: true as const, data: result };
  } catch (err) {
    return handleActionError("allocateSeatingAction", err);
  }
}

export async function publishSeatingAction(input: {
  examId: string;
  scheduleId: string;
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx, "exam.seating.manage");
    const school = await requireSchool(ctx);

    const [ex, sc] = await Promise.all([
      verifyExamOwnership(school.id, input.examId, ctx, "publishSeatingAction"),
      verifyScheduleOwnership(
        school.id,
        input.scheduleId,
        ctx,
        "publishSeatingAction",
      ),
    ]);
    if (!ex.success || !sc.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || sc.message || "Access denied.",
      };
    }

    const result = await publishSeating({
      schoolId: school.id,
      examId: input.examId,
      scheduleId: input.scheduleId,
      actor: {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
    });

    revalidatePath(`/exams/${input.examId}/seating`);
    revalidatePath(`/exams/${input.examId}/seating/grid/${input.scheduleId}`);
    revalidatePath("/teacher/exam-seating");
    return { success: true as const, data: result };
  } catch (err) {
    return handleActionError("publishSeatingAction", err);
  }
}

export async function getSeatingGridAction(input: {
  scheduleId: string;
  roomId?: string;
  mode?: "INVIGILATOR" | "NOTICE_BOARD";
}) {
  try {
    const ctx = await requireAuth(EXAM_STAFF_ROLES);
    requireExamPermission(ctx, "exam.seating.view");
    const school = await requireSchool(ctx);

    const sc = await verifyScheduleOwnership(
      school.id,
      input.scheduleId,
      ctx,
      "getSeatingGridAction",
    );
    if (!sc.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: sc.message || "Access denied.",
      };
    }

    const grid = await getSeatingGrid({
      schoolId: school.id,
      scheduleId: input.scheduleId,
      roomId: input.roomId,
      mode: input.mode ?? "INVIGILATOR",
    });
    return { success: true as const, data: grid };
  } catch (err) {
    return handleActionError("getSeatingGridAction", err);
  }
}

export async function evaluateClassEligibilityAction(input: {
  examId: string;
  classId: string;
  persistHolds?: boolean;
  asOfDate?: string;
}) {
  try {
    const ctx = await requireAuth(ADMIT_CARD_STAFF_ROLES);
    requireExamPermission(
      ctx,
      input.persistHolds ? "exam.admit_card.manage" : "exam.admit_card.view",
    );
    const school = await requireSchool(ctx);

    const [ex, cls] = await Promise.all([
      verifyExamOwnership(school.id, input.examId, ctx, "evaluateClassEligibility"),
      verifyClassOwnership(school.id, input.classId, ctx, "evaluateClassEligibility"),
    ]);
    if (!ex.success || !cls.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || cls.message || "Access denied.",
      };
    }

    const classStudents = await withTenant(school.id, async (tx) => {
      return await tx.query.students.findMany({
        where: and(
          eq(students.schoolId, school.id),
          eq(students.currentClassId, input.classId),
          eq(students.isActive, true),
          isNull(students.deletedAt),
        ),
        columns: { id: true },
      });
    });

    const resultsMap = await evaluateHallTicketEligibilityBatch(
      school.id,
      input.examId,
      classStudents.map((s) => s.id),
      {
        persistHolds: Boolean(input.persistHolds),
        actorUserId: ctx.userId,
        asOfDate: input.asOfDate,
      },
    );

    if (input.persistHolds) {
      revalidatePath("/exams/admit-cards");
    }

    return {
      success: true as const,
      data: Array.from(resultsMap.values()),
    };
  } catch (err) {
    return handleActionError("evaluateClassEligibilityAction", err);
  }
}

export async function recordAttendanceCondonationAction(input: {
  examId: string;
  studentId: string;
  condonationStatus: "SCHOOL_INTERNAL_APPROVED" | "BOARD_CONDONATION_REF_LOGGED";
  condonationRef?: string | null;
  condonationReason: string;
}) {
  try {
    const ctx = await requireAuth(["PRINCIPAL", "SUPER_ADMIN"] as const);
    if (!canCondoneExamAttendance(ctx.role)) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: "Only Principal (or Super Admin) may approve attendance condonation.",
      };
    }
    const school = await requireSchool(ctx);

    const [ex, st] = await Promise.all([
      verifyExamOwnership(school.id, input.examId, ctx, "recordAttendanceCondonation"),
      verifyStudentOwnership(school.id, input.studentId, ctx, "recordAttendanceCondonation"),
    ]);
    if (!ex.success || !st.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || st.message || "Access denied.",
      };
    }

    const result = await recordAttendanceCondonation({
      schoolId: school.id,
      examId: input.examId,
      studentId: input.studentId,
      condonationStatus: input.condonationStatus,
      condonationRef: input.condonationRef,
      condonationReason: input.condonationReason,
      actor: {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
    });

    revalidatePath("/exams/admit-cards");
    revalidatePath("/portal/admit-cards");
    return { success: true as const, data: result };
  } catch (err) {
    return handleActionError("recordAttendanceCondonationAction", err);
  }
}

export async function startBulkHallTicketJobAction(input: {
  examId: string;
  classId: string;
}) {
  try {
    const ctx = await requireAuth(ADMIT_CARD_STAFF_ROLES);
    requireExamPermission(ctx, "exam.admit_card.manage");
    const school = await requireSchool(ctx);

    const [ex, cls] = await Promise.all([
      verifyExamOwnership(school.id, input.examId, ctx, "startBulkHallTicketJob"),
      verifyClassOwnership(school.id, input.classId, ctx, "startBulkHallTicketJob"),
    ]);
    if (!ex.success || !cls.success) {
      return {
        success: false as const,
        errorCode: "FORBIDDEN",
        message: ex.message || cls.message || "Access denied.",
      };
    }

    const created = await withTenant(school.id, async (tx) => {
      const [row] = await tx
        .insert(hallTicketJobs)
        .values({
          schoolId: school.id,
          examId: input.examId,
          classId: input.classId,
          status: "QUEUED",
          requestedById: ctx.userId,
        })
        .returning();
      return row!;
    });

    await dispatchBulkHallTicketJob({
      jobId: created.id,
      schoolId: school.id,
      examId: input.examId,
      classId: input.classId,
    });

    revalidatePath("/exams/admit-cards");
    return { success: true as const, data: created };
  } catch (err) {
    return handleActionError("startBulkHallTicketJobAction", err);
  }
}

export async function listHallTicketJobsAction(input: {
  examId: string;
  classId?: string;
}) {
  try {
    const ctx = await requireAuth(ADMIT_CARD_STAFF_ROLES);
    requireExamPermission(ctx, "exam.admit_card.view");
    const school = await requireSchool(ctx);

    await detectAndRecoverStuckHallTicketJobs({ schoolId: school.id });

    const jobs = await withTenant(school.id, async (tx) => {
      const filters = [
        eq(hallTicketJobs.schoolId, school.id),
        eq(hallTicketJobs.examId, input.examId),
      ];
      if (input.classId) {
        filters.push(eq(hallTicketJobs.classId, input.classId));
      }
      return await tx.query.hallTicketJobs.findMany({
        where: and(...filters),
        orderBy: [desc(hallTicketJobs.createdAt)],
        limit: 15,
      });
    });

    return { success: true as const, data: jobs };
  } catch (err) {
    return handleActionError("listHallTicketJobsAction", err);
  }
}

export async function retryFailedHallTicketRowsAction(input: { jobId: string }) {
  try {
    const ctx = await requireAuth(ADMIT_CARD_STAFF_ROLES);
    requireExamPermission(ctx, "exam.admit_card.manage");
    const school = await requireSchool(ctx);

    const job = await withTenant(school.id, async (tx) => {
      return await tx.query.hallTicketJobs.findFirst({
        where: and(
          eq(hallTicketJobs.id, input.jobId),
          eq(hallTicketJobs.schoolId, school.id),
        ),
      });
    });

    if (!job) {
      return {
        success: false as const,
        errorCode: "NOT_FOUND",
        message: "Hall ticket bulk job not found.",
      };
    }

    await dispatchBulkHallTicketJob({
      jobId: job.id,
      schoolId: school.id,
      examId: job.examId,
      classId: job.classId,
      retryFailedOnly: true,
    });

    revalidatePath("/exams/admit-cards");
    return { success: true as const, data: { jobId: job.id } };
  } catch (err) {
    return handleActionError("retryFailedHallTicketRowsAction", err);
  }
}

export async function getHallTicketZipDownloadUrlAction(input: {
  jobId: string;
}) {
  try {
    const ctx = await requireAuth(ADMIT_CARD_STAFF_ROLES);
    requireExamPermission(ctx, "exam.admit_card.view");
    const school = await requireSchool(ctx);

    const url = await getHallTicketZipPresignedUrl(
      input.jobId,
      school.id,
      3600,
    );
    return { success: true as const, data: { url, expiresInSeconds: 3600 } };
  } catch (err) {
    return handleActionError("getHallTicketZipDownloadUrlAction", err);
  }
}
