"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function generateExamScheduleAction(input: {
  examId: string;
  minGapDays: number;
  defaultStartTime: string;
  defaultDurationMinutes: number;
  requiredInvigilatorsPerRoom: number;
  cwsnTurnaroundBufferMinutes: number;
}) {
  const res = await serverTrpcMutation<any>(
    "exams.generateScheduleProposal",
    input,
  );
  if (res?.success) revalidatePath(`/exams/${input.examId}/schedule`);
  return res;
}

export async function decideProposalAction(
  examId: string,
  proposalId: string,
  decision: "ACCEPTED" | "REJECTED",
) {
  const res = await serverTrpcMutation<any>("exams.decideProposal", {
    examId,
    proposalId,
    decision,
  });
  if (res?.success) revalidatePath(`/exams/${examId}/schedule`);
  return res;
}

export async function submitForApprovalAction(
  examId: string,
  lockOnPublish: boolean,
) {
  const res = await serverTrpcMutation<any>("exams.submitForApproval", {
    examId,
    lockOnPublish,
  });
  if (res?.success) {
    revalidatePath(`/exams/${examId}/schedule`);
    revalidatePath("/principal/exam-approvals");
  }
  return res;
}
