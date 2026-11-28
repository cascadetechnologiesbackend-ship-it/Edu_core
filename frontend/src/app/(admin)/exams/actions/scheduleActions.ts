"use server";

import { db } from "@/db";
import {
  examSchedules,
  examMarkDistributions,
  exams,
  markEntries,
  students,
} from "@/db/schema";
import { eq, and, inArray, isNull, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { requireExamPermission, hasExamPermission } from "@/lib/examPermissions";
import { notifyDatesheetPublished } from "@/lib/examNotifications";
import {
  syncDatesheetToCalendar,
  removeDatesheetFromCalendar,
} from "@/lib/examCalendarSync";
import {
  checkScheduleConflicts,
  getAvailableInvigilators,
} from "@/lib/timetableClashEngine";
import { validateSectionRoom, normalizeRoomCode } from "@/lib/roomsService";
import { withTenant } from "@/db";
import { z } from "zod";

const ADMIN_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
] as const;

const CreateScheduleSchema = z.object({
  examId: z.string().uuid("Invalid exam ID"),
  classId: z.string().uuid("Invalid class ID"),
  subjectId: z.string().uuid("Invalid subject ID"),
  examDate: z.string().min(1, "Exam date required"),
  startTime: z.string().min(1, "Start time required"),
  durationMinutes: z.number().positive().default(180),
  maxMarks: z.number().positive("Max marks must be positive"),
  passingMarks: z.number().positive("Passing marks must be positive"),
  roomId: z.string().uuid().optional().nullable(),
  roomNumber: z.string().optional(),
  invigilatorId: z.string().uuid().optional().nullable(),
  overrideConflicts: z.boolean().optional(),
});

import {
  verifyExamOwnership,
  verifyClassOwnership,
  verifyScheduleOwnership,
} from "@/lib/examIsolation";

export async function createExamSchedule(data: z.infer<typeof CreateScheduleSchema>) {
  const ctx = await requireAuth(ADMIN_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const parsed = CreateScheduleSchema.safeParse(data);
  if (!parsed.success) {
    return { success: false, errors: parsed.error.flatten().fieldErrors };
  }

  const {
    examId,
    classId,
    subjectId,
    examDate,
    startTime,
    durationMinutes,
    maxMarks,
    passingMarks,
    roomId,
    roomNumber,
    invigilatorId,
    overrideConflicts,
  } = parsed.data;

  const examVerification = await verifyExamOwnership(school.id, examId, ctx, "createExamSchedule");
  if (!examVerification.success) {
    return { success: false, error: examVerification.error, message: examVerification.message };
  }

  // WP8 Snapshot Freeze: Reject exam_schedules mutations while SUBMITTED_FOR_APPROVAL
  const examStatusRow = await withTenant(school.id, (tx) =>
    tx.query.exams.findFirst({
      where: and(eq(exams.id, examId), eq(exams.schoolId, school.id)),
      columns: { approvalStatus: true, isLocked: true },
    }),
  );
  if (
    examStatusRow &&
    (examStatusRow.isLocked ||
      examStatusRow.approvalStatus === "SUBMITTED_FOR_APPROVAL")
  ) {
    return {
      success: false,
      error: "SCHEDULE_FROZEN",
      message:
        "Exam schedule is frozen while awaiting Principal approval or locked.",
    };
  }

  const classVerification = await verifyClassOwnership(school.id, classId, ctx, "createExamSchedule");
  if (!classVerification.success) {
    return { success: false, error: classVerification.error, message: classVerification.message };
  }

  let resolvedRoomId: string | null = roomId ?? null;
  let resolvedRoomNumber: string | null = roomNumber?.trim()
    ? normalizeRoomCode(roomNumber)
    : null;

  if (resolvedRoomId) {
    try {
      const validRoom = await withTenant(school.id, (tx) =>
        validateSectionRoom(tx, school.id, resolvedRoomId!),
      );
      resolvedRoomId = validRoom.id;
      resolvedRoomNumber = validRoom.code;
    } catch (roomErr: any) {
      return {
        success: false,
        message: roomErr?.message || "Invalid room selected for this school.",
      };
    }
  }

  // S11 Layer 5: Timetable clash detection
  const conflictReport = await checkScheduleConflicts({
    schoolId: school.id,
    examId,
    classId,
    subjectId,
    examDate,
    startTime,
    durationMinutes,
    roomId: resolvedRoomId,
    roomNumber: resolvedRoomNumber,
    invigilatorId: invigilatorId ?? null,
  });

  if (conflictReport.hasConflict) {
    if (!overrideConflicts) {
      return {
        success: false,
        conflictError: true,
        conflicts: conflictReport.conflicts,
        canOverride: hasExamPermission(ctx.role, "exam.schedule.conflict.override"),
        message: "Timetable conflicts detected.",
      };
    }
    requireExamPermission(ctx.role, "exam.schedule.conflict.override");
  }

  const [schedule] = await db
    .insert(examSchedules)
    .values({
      schoolId: school.id,
      examId,
      classId,
      subjectId,
      examDate,
      startTime,
      durationMinutes,
      maxMarks: maxMarks.toFixed(2),
      passingMarks: passingMarks.toFixed(2),
      roomId: resolvedRoomId,
      roomNumber: resolvedRoomNumber,
      invigilatorId: invigilatorId ?? null,
    })
    .returning();

  revalidatePath("/exams/schedule");
  return { success: true, schedule };
}

export async function deleteExamSchedule(scheduleId: string, examId?: string) {
  const ctx = await requireAuth(ADMIN_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const scheduleVerification = await verifyScheduleOwnership(school.id, scheduleId, ctx, "deleteExamSchedule");
  if (!scheduleVerification.success) {
    return { success: false, error: scheduleVerification.error, message: scheduleVerification.message };
  }

  // Layer 8: Fail-closed mark guard: check if mark entries exist for this schedule paper
  const schedule = await db.query.examSchedules.findFirst({
    where: and(eq(examSchedules.id, scheduleId), eq(examSchedules.schoolId, school.id)),
  });

  if (!schedule) {
    return { success: false, message: "Exam schedule not found." };
  }

  const markCheck = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(markEntries)
    .innerJoin(students, eq(markEntries.studentId, students.id))
    .where(
      and(
        eq(markEntries.schoolId, school.id),
        eq(markEntries.examId, schedule.examId),
        eq(markEntries.subjectId, schedule.subjectId),
        eq(students.currentClassId, schedule.classId),
      ),
    );

  const marksCount = Number(markCheck[0]?.count ?? 0);
  if (marksCount > 0) {
    return {
      success: false,
      message: `Cannot delete exam schedule: ${marksCount} student mark entries have already been recorded for this examination paper. Void or clear existing marks first.`,
    };
  }

  await db
    .delete(examSchedules)
    .where(and(eq(examSchedules.id, scheduleId), eq(examSchedules.schoolId, school.id)));

  // S11 Layer 4: Remove deleted schedule from Academic Calendar
  try {
    await removeDatesheetFromCalendar({
      schoolId: school.id,
      scheduleIds: [scheduleId],
    });
  } catch (calErr) {
    console.error("[deleteExamSchedule] Calendar removal error:", calErr);
  }

  if (examId) {
    revalidatePath(`/exams/${examId}`);
  }
  revalidatePath("/exams/schedule");
  return { success: true, message: "Schedule deleted successfully" };
}

export async function publishDatesheet(scheduleIds: string[]) {
  const ctx = await requireAuth(ADMIN_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  if (!scheduleIds || scheduleIds.length === 0) {
    return { success: false, message: "No schedules provided" };
  }

  await db
    .update(examSchedules)
    .set({
      datesheetPublishedAt: new Date(),
      datesheetPublishedById: ctx.userId,
      updatedAt: new Date(),
    })
    .where(
      and(
        inArray(examSchedules.id, scheduleIds),
        eq(examSchedules.schoolId, school.id),
      ),
    );

  // S11 Layer 3: Dispatch Datesheet Published Notification
  try {
    await notifyDatesheetPublished({
      schoolId: school.id,
      scheduleIds,
      triggeredById: ctx.userId,
    });
  } catch (notifErr) {
    console.error("[publishDatesheet] Notification dispatch error:", notifErr);
  }

  // S11 Layer 4: Sync to Academic Calendar & Events
  try {
    await syncDatesheetToCalendar({
      schoolId: school.id,
      scheduleIds,
      triggeredById: ctx.userId,
    });
  } catch (calErr) {
    console.error("[publishDatesheet] Calendar sync error:", calErr);
  }

  revalidatePath("/exams/schedule");
  revalidatePath("/portal/admit-cards");
  return { success: true };
}

export async function unpublishDatesheet(scheduleIds: string[]) {
  const ctx = await requireAuth(ADMIN_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  if (!scheduleIds || scheduleIds.length === 0) {
    return { success: false, message: "No schedules provided" };
  }

  await db
    .update(examSchedules)
    .set({
      datesheetPublishedAt: null,
      datesheetPublishedById: null,
      updatedAt: new Date(),
    })
    .where(
      and(
        inArray(examSchedules.id, scheduleIds),
        eq(examSchedules.schoolId, school.id),
      ),
    );

  // S11 Layer 4: Remove from Academic Calendar & Events
  try {
    await removeDatesheetFromCalendar({
      schoolId: school.id,
      scheduleIds,
    });
  } catch (calErr) {
    console.error("[unpublishDatesheet] Calendar removal error:", calErr);
  }

  revalidatePath("/exams/schedule");
  revalidatePath("/portal/admit-cards");
  return { success: true };
}

export async function setMarkDistribution(input: {
  examId: string;
  classId: string;
  subjectId: string;
  componentId?: string | null;
  maxMarks: number;
  passingMarks?: number;
  sortOrder?: number;
}) {
  const ctx = await requireAuth(ADMIN_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const examVerification = await verifyExamOwnership(school.id, input.examId, ctx, "setMarkDistribution");
  if (!examVerification.success) {
    return { success: false, error: examVerification.error, message: examVerification.message };
  }

  const classVerification = await verifyClassOwnership(school.id, input.classId, ctx, "setMarkDistribution");
  if (!classVerification.success) {
    return { success: false, error: classVerification.error, message: classVerification.message };
  }

  const componentIdVal = input.componentId ?? null;

  const existing = await db.query.examMarkDistributions.findFirst({
    where: and(
      eq(examMarkDistributions.schoolId, school.id),
      eq(examMarkDistributions.examId, input.examId),
      eq(examMarkDistributions.classId, input.classId),
      eq(examMarkDistributions.subjectId, input.subjectId),
      componentIdVal
        ? eq(examMarkDistributions.componentId, componentIdVal)
        : isNull(examMarkDistributions.componentId),
    ),
  });

  if (existing) {
    await db
      .update(examMarkDistributions)
      .set({
        maxMarks: input.maxMarks.toFixed(2),
        passingMarks: input.passingMarks?.toFixed(2) ?? (input.maxMarks * 0.33).toFixed(2),
        sortOrder: input.sortOrder ?? existing.sortOrder,
        updatedAt: new Date(),
      })
      .where(eq(examMarkDistributions.id, existing.id));
  } else {
    await db.insert(examMarkDistributions).values({
      schoolId: school.id,
      examId: input.examId,
      classId: input.classId,
      subjectId: input.subjectId,
      componentId: componentIdVal,
      maxMarks: input.maxMarks.toFixed(2),
      passingMarks: input.passingMarks?.toFixed(2) ?? (input.maxMarks * 0.33).toFixed(2),
      sortOrder: input.sortOrder ?? 0,
    });
  }

  revalidatePath("/exams/schedule");
  return { success: true };
}

export async function checkScheduleConflictsAction(data: {
  scheduleId?: string;
  examId: string;
  classId: string;
  subjectId: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  roomId?: string | null;
  roomNumber?: string | null;
  invigilatorId?: string | null;
}) {
  const ctx = await requireAuth(ADMIN_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const report = await checkScheduleConflicts({
    ...data,
    schoolId: school.id,
  });

  return {
    success: true,
    hasConflict: report.hasConflict,
    conflicts: report.conflicts,
    canOverride: hasExamPermission(ctx.role, "exam.schedule.conflict.override"),
  };
}

export async function getAvailableInvigilatorsAction(params: {
  examDate: string;
  startTime: string;
  durationMinutes: number;
}) {
  const ctx = await requireAuth(ADMIN_ROLES);
  requireExamPermission(ctx.role, "exam.schedule.manage");
  const school = await requireSchool(ctx);

  const invigilators = await getAvailableInvigilators(
    school.id,
    params.examDate,
    params.startTime,
    params.durationMinutes,
  );

  return { success: true, invigilators };
}
