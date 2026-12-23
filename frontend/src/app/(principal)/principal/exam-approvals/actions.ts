"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function decideExamApprovalAction(input: {
  examId: string;
  action: "APPROVE_NOW" | "SCHEDULE" | "REJECT";
  scheduledApprovalAt?: string;
  rejectionReason?: string;
  lockOnPublish?: boolean;
}) {
  try {
    const res = await serverTrpcMutation<
      | { success: true; finishedMessage: string }
      | { success: false; error: string }
    >("principal.decideExamApproval", input);
    if (res.success) {
      revalidatePath("/principal/exam-approvals");
      revalidatePath("/exams/dashboard");
    }
    return res;
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Approval action failed",
    };
  }
}
