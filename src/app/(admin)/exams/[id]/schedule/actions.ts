"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import {
  generateExamSchedule,
  decideScheduleProposal,
  submitExamForApproval,
} from "@schoolmitra/backend/lib/examTimetableGenerator";

async function getAuthorizedActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "EXAM_COORDINATOR",
    "PRINCIPAL",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/exams/schedule", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    throw new Error("FORBIDDEN: Access denied.");
  }
  const school = await requireSchool(ctx);
  return {
    schoolId: school.id,
    actor: {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    },
  };
}

export async function generateExamScheduleAction(input: {
  examId: string;
  minGapDays: number;
  defaultStartTime: string;
  defaultDurationMinutes: number;
  requiredInvigilatorsPerRoom: number;
  cwsnTurnaroundBufferMinutes: number;
}) {
  try {
    const { schoolId, actor } = await getAuthorizedActor();
    const res = await generateExamSchedule(schoolId, input, actor);
    revalidatePath(`/exams/${input.examId}/schedule`);
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to generate schedule",
    };
  }
}

export async function decideProposalAction(
  examId: string,
  proposalId: string,
  decision: "ACCEPTED" | "REJECTED",
) {
  try {
    const { schoolId, actor } = await getAuthorizedActor();
    await decideScheduleProposal(schoolId, proposalId, decision, actor);
    revalidatePath(`/exams/${examId}/schedule`);
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to update proposal",
    };
  }
}

export async function submitForApprovalAction(
  examId: string,
  lockOnPublish: boolean,
) {
  try {
    const { schoolId, actor } = await getAuthorizedActor();
    const res = await submitExamForApproval(schoolId, examId, actor, {
      lockOnPublish,
    });
    revalidatePath(`/exams/${examId}/schedule`);
    revalidatePath("/principal/exam-approvals");
    return { success: true as const, snapshot: res.snapshot };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to submit for approval",
    };
  }
}
