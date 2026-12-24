import { assertQueryBudget } from "@schoolmitra/database";
import { and, desc, eq, inArray } from "drizzle-orm";
import {
  auditLogs,
  exams,
  leaveRequests,
  rolloverRuns,
  studentLeaveRequests,
} from "@schoolmitra/database/schema";
import {
  approveExamScheduleNow,
  rejectExamSchedule,
  scheduleExamApproval,
} from "@/lib/examTimetableGenerator";
import {
  approveMarksForActor,
  returnMarksForRevisionForActor,
} from "@/lib/exams/examsOperationsService";
import { getPrincipalConsoleMetrics } from "@/lib/roleConsoleEngine";
import { executeRolloverRun, rollbackRolloverRun } from "@/lib/rolloverEngine";
import { assertRouteAccess } from "@/lib/routeGuards";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { isOversightRole, OVERSIGHT_READ_ROLES } from "@/lib/teacherAuthGuards";
import { withTenant } from "@/lib/tenant";
import {
  principalExamDecisionSchema,
  rollbackRolloverSchema,
} from "@schoolmitra/validators";

export async function getPrincipalDashboardMetricsForActor() {
  const ctx = await requireAuth([...OVERSIGHT_READ_ROLES]);
  const school = await requireSchool(ctx);

  const metrics = await assertQueryBudget(
    async () => getPrincipalConsoleMetrics(school.id),
    { maxQueries: 20, label: "Principal Dashboard Metrics" },
  );

  return {
    success: true as const,
    schoolName: school.name,
    metrics,
  };
}

export async function approvePendingMarksForPrincipal(input: {
  examId: string;
  classId: string;
  subjectId: string;
  reason?: string | undefined;
}) {
  const ctx = await requireAuth([...OVERSIGHT_READ_ROLES]);
  if (!isOversightRole(ctx.role)) {
    return { success: false, error: "Principal or administrative oversight role required." };
  }
  return await approveMarksForActor({
    examId: input.examId,
    classId: input.classId,
    subjectId: input.subjectId,
    reason: input.reason?.trim() || "Approved and locked via Principal Dashboard queue",
  });
}

export async function returnPendingMarksForPrincipal(input: {
  examId: string;
  classId: string;
  subjectId: string;
  reason: string;
}) {
  const ctx = await requireAuth([...OVERSIGHT_READ_ROLES]);
  if (!isOversightRole(ctx.role)) {
    return { success: false, error: "Principal or administrative oversight role required." };
  }
  const trimmed = input.reason?.trim();
  if (!trimmed) {
    return { success: false, error: "A return reason is required." };
  }
  return await returnMarksForRevisionForActor({
    examId: input.examId,
    classId: input.classId,
    subjectId: input.subjectId,
    reason: trimmed,
  });
}

export async function decideStaffLeaveForPrincipal(input: {
  leaveRequestId: string;
  decision: "APPROVE" | "REJECT";
  reason?: string | undefined;
}) {
  const ctx = await requireAuth([...OVERSIGHT_READ_ROLES]);
  if (!isOversightRole(ctx.role)) {
    return { success: false, error: "Oversight role required to decide leave requests." };
  }
  const school = await requireSchool(ctx);
  const trimmedReason = input.reason?.trim() || null;

  if (input.decision === "REJECT" && !trimmedReason) {
    return { success: false, error: "A rejection reason is required." };
  }

  const now = new Date();
  const targetStatus = input.decision === "APPROVE" ? "HR_APPROVED" : "REJECTED";

  const updated = await withTenant(school.id, async (tx) => {
    const existing = await tx.query.leaveRequests.findFirst({
      where: and(
        eq(leaveRequests.id, input.leaveRequestId),
        eq(leaveRequests.schoolId, school.id),
        inArray(leaveRequests.status, ["PENDING", "HOD_APPROVED"]),
      ),
    });
    if (!existing) return null;

    await tx
      .update(leaveRequests)
      .set({
        status: targetStatus,
        hrApprovedById: ctx.userId,
        hrApprovedAt: now,
        rejectionReason:
          input.decision === "REJECT" ? trimmedReason : existing.rejectionReason,
      })
      .where(and(eq(leaveRequests.id, existing.id), eq(leaveRequests.schoolId, school.id)));

    await tx.insert(auditLogs).values({
      userId: ctx.userId,
      userEmail: ctx.email || "principal@schoolmitra.com",
      userRole: ctx.role,
      schoolId: school.id,
      action: "WRITE",
      tableName: "leave_requests",
      recordId: existing.id,
      purposeId: "principal_leave_decision",
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        decision: input.decision,
        previousStatus: existing.status,
        newStatus: targetStatus,
        reason: trimmedReason,
      },
    });

    return existing;
  });

  if (!updated) {
    return { success: false, error: "Leave request not found or already decided." };
  }
  return { success: true };
}

export async function decideStudentLeaveForPrincipal(input: {
  leaveRequestId: string;
  decision: "APPROVE" | "REJECT";
  note?: string | undefined;
}) {
  const ctx = await requireAuth([...OVERSIGHT_READ_ROLES]);
  if (!isOversightRole(ctx.role)) {
    return { success: false, error: "Oversight role required to decide student leaves." };
  }
  const school = await requireSchool(ctx);
  const trimmedNote = input.note?.trim() || null;

  if (input.decision === "REJECT" && !trimmedNote) {
    return { success: false, error: "A rejection note is required." };
  }

  const now = new Date();
  const targetStatus = input.decision === "APPROVE" ? "APPROVED" : "REJECTED";

  const updated = await withTenant(school.id, async (tx) => {
    const existing = await tx.query.studentLeaveRequests.findFirst({
      where: and(
        eq(studentLeaveRequests.id, input.leaveRequestId),
        eq(studentLeaveRequests.schoolId, school.id),
        eq(studentLeaveRequests.status, "PENDING"),
      ),
    });
    if (!existing) return null;

    await tx
      .update(studentLeaveRequests)
      .set({
        status: targetStatus,
        decidedByUserId: ctx.userId,
        decisionNote: trimmedNote,
        decidedAt: now,
        updatedAt: now,
      })
      .where(
        and(
          eq(studentLeaveRequests.id, existing.id),
          eq(studentLeaveRequests.schoolId, school.id),
        ),
      );

    await tx.insert(auditLogs).values({
      userId: ctx.userId,
      userEmail: ctx.email || "principal@schoolmitra.com",
      userRole: ctx.role,
      schoolId: school.id,
      action: "WRITE",
      tableName: "student_leave_requests",
      recordId: existing.id,
      purposeId: "principal_student_leave_decision",
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        decision: input.decision,
        previousStatus: existing.status,
        newStatus: targetStatus,
        note: trimmedNote,
      },
    });

    return existing;
  });

  if (!updated) {
    return { success: false, error: "Student leave request not found or already decided." };
  }
  return { success: true };
}

export async function listExamApprovalsForPrincipal() {
  const ctx = await requireAuth(["PRINCIPAL", "SUPER_ADMIN"] as const);
  const access = assertRouteAccess(ctx.role, "/principal/exam-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    throw new Error("FORBIDDEN: Principal access required.");
  }
  const school = await requireSchool(ctx);

  const rows = await withTenant(school.id, (tx) =>
    tx.query.exams.findMany({
      where: (t, { and: andFn }) =>
        andFn(
          eq(t.schoolId, school.id),
          inArray(t.approvalStatus, ["SUBMITTED_FOR_APPROVAL", "APPROVED", "PUBLISHED"]),
        ),
      orderBy: [desc(exams.submittedAt), desc(exams.createdAt)],
    }),
  );

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    examSeriesType: r.examSeriesType,
    approvalStatus: r.approvalStatus,
    submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null,
    scheduledApprovalAt: r.scheduledApprovalAt
      ? r.scheduledApprovalAt.toISOString()
      : null,
    snapshot:
      r.approvalSnapshot && typeof r.approvalSnapshot === "object"
        ? (r.approvalSnapshot as Record<string, any>)
        : {},
  }));
}

export async function decideExamApprovalForPrincipal(input: {
  examId: string;
  action: "APPROVE_NOW" | "SCHEDULE" | "REJECT";
  scheduledApprovalAt?: string | undefined;
  rejectionReason?: string | undefined;
  lockOnPublish?: boolean | undefined;
}) {
  const parsed = principalExamDecisionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false as const,
      error: parsed.error.issues[0]?.message || "Invalid decision input",
    };
  }

  const ctx = await requireAuth(["PRINCIPAL", "SUPER_ADMIN"] as const);
  const access = assertRouteAccess(ctx.role, "/principal/exam-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    throw new Error("FORBIDDEN: Principal access required.");
  }
  const school = await requireSchool(ctx);
  const actor = {
    userId: ctx.userId,
    email: ctx.email || "principal@schoolmitra.internal",
    role: ctx.role,
  };
  const d = parsed.data;

  try {
    if (d.action === "APPROVE_NOW") {
      await approveExamScheduleNow(school.id, d.examId, actor, {
        ...(d.lockOnPublish !== undefined ? { lockOnPublish: d.lockOnPublish } : {}),
      });
      return { success: true as const, finishedMessage: "Published" };
    }

    if (d.action === "SCHEDULE") {
      await scheduleExamApproval(school.id, d.examId, d.scheduledApprovalAt, actor, {
        ...(d.lockOnPublish !== undefined ? { lockOnPublish: d.lockOnPublish } : {}),
      });
      return {
        success: true as const,
        finishedMessage: `Approved and scheduled for publication on ${d.scheduledApprovalAt.slice(0, 10)}`,
      };
    }

    await rejectExamSchedule(school.id, d.examId, d.rejectionReason, actor);
    return { success: true as const, finishedMessage: "Rejected and returned for revision" };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Approval action failed",
    };
  }
}

export async function listRolloverRunsForPrincipal() {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
  const access = assertRouteAccess(ctx.role, "/principal/rollover-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const school = await requireSchool(ctx);
  return await withTenant(school.id, async (tx) =>
    tx.query.rolloverRuns.findMany({
      where: eq(rolloverRuns.schoolId, school.id),
      orderBy: [desc(rolloverRuns.createdAt)],
    }),
  );
}

export async function approveAndCommitRolloverForPrincipal(runId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
  const access = assertRouteAccess(ctx.role, "/principal/rollover-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const school = await requireSchool(ctx);
  return await executeRolloverRun(school.id, runId, {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  });
}

export async function rollbackRolloverForPrincipal(input: {
  runId: string;
  confirmNewYearLabel: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
  const access = assertRouteAccess(ctx.role, "/principal/rollover-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const parsed = rollbackRolloverSchema.parse(input);
  const school = await requireSchool(ctx);
  return await rollbackRolloverRun(
    school.id,
    parsed.runId,
    parsed.confirmNewYearLabel,
    { userId: ctx.userId, email: ctx.email, role: ctx.role },
  );
}
