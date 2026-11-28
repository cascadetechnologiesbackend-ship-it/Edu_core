"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { principalExamDecisionSchema } from "@schoolmitra/validators";
import {
  approveExamScheduleNow,
  scheduleExamApproval,
  rejectExamSchedule,
} from "@schoolmitra/backend/lib/examTimetableGenerator";

async function getPrincipalContext() {
  const ctx = await requireAuth(["PRINCIPAL", "SUPER_ADMIN"] as const);
  const access = assertRouteAccess(ctx.role, "/principal/exam-approvals", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    throw new Error("FORBIDDEN: Principal access required.");
  }
  const school = await requireSchool(ctx);
  return {
    schoolId: school.id,
    actor: {
      userId: ctx.userId,
      email: ctx.email || "principal@schoolmitra.internal",
      role: ctx.role,
    },
  };
}

export async function decideExamApprovalAction(input: {
  examId: string;
  action: "APPROVE_NOW" | "SCHEDULE" | "REJECT";
  scheduledApprovalAt?: string;
  rejectionReason?: string;
  lockOnPublish?: boolean;
}) {
  try {
    const parsed = principalExamDecisionSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false as const,
        error: parsed.error.issues[0]?.message || "Invalid decision input",
      };
    }

    const { schoolId, actor } = await getPrincipalContext();
    const d = parsed.data;

    if (d.action === "APPROVE_NOW") {
      await approveExamScheduleNow(schoolId, d.examId, actor, {
        ...(d.lockOnPublish !== undefined ? { lockOnPublish: d.lockOnPublish } : {}),
      });
      revalidatePath("/principal/exam-approvals");
      revalidatePath("/exams/dashboard");
      return { success: true as const, finishedMessage: "Published" };
    }

    if (d.action === "SCHEDULE") {
      await scheduleExamApproval(schoolId, d.examId, d.scheduledApprovalAt, actor, {
        ...(d.lockOnPublish !== undefined ? { lockOnPublish: d.lockOnPublish } : {}),
      });
      revalidatePath("/principal/exam-approvals");
      return {
        success: true as const,
        finishedMessage: `Approved and scheduled for publication on ${d.scheduledApprovalAt.slice(0, 10)}`,
      };
    }

    await rejectExamSchedule(schoolId, d.examId, d.rejectionReason, actor);
    revalidatePath("/principal/exam-approvals");
    return { success: true as const, finishedMessage: "Rejected and returned for revision" };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Approval action failed",
    };
  }
}
