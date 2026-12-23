"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface ApplyLeaveInput {
  leaveType: "CASUAL" | "SICK" | "EMERGENCY" | "OTHER";
  startDate: string;
  endDate: string;
  reason: string;
  attachmentS3Key?: string;
}

export async function applyStudentLeave(
  studentId: string,
  input: ApplyLeaveInput,
) {
  const res = await serverTrpcMutation<{
    success: boolean;
    leaveRequestId?: string;
    message?: string;
    error?: string;
    piiBlocked?: boolean;
    detectedTypes?: string[];
  }>("parent.applyStudentLeave", { studentId, ...input });
  if (res.success) {
    revalidatePath("/parent/dashboard");
    revalidatePath("/parent/profile");
    revalidatePath("/parent/more/leave");
  }
  return res;
}

export async function cancelStudentLeave(leaveRequestId: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    message?: string;
    error?: string;
  }>("parent.cancelStudentLeave", { leaveRequestId });
  if (res.success) {
    revalidatePath("/parent/dashboard");
    revalidatePath("/parent/profile");
    revalidatePath("/parent/more/leave");
  }
  return res;
}

export async function getStudentLeaveRequests(studentId: string) {
  return await serverTrpcQuery<any[]>("parent.getStudentLeaveRequests", {
    studentId,
  });
}
