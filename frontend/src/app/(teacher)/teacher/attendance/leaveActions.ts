"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface TeacherPendingLeaveItem {
  id: string;
  studentId: string;
  studentName: string;
  rollNumber: string | null;
  className: string;
  sectionName: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  reason: string;
  attachmentS3Key: string | null;
  createdAt: string;
  hoursPending: number;
}

export async function getTeacherPendingLeaveRequests(): Promise<
  TeacherPendingLeaveItem[]
> {
  return await serverTrpcQuery<TeacherPendingLeaveItem[]>(
    "teacher.getPendingLeaveRequests",
  );
}

export async function decideLeaveRequest(
  leaveRequestId: string,
  decision: "APPROVED" | "REJECTED",
  note?: string,
) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    message?: string;
  }>("teacher.decideLeaveRequest", {
    leaveRequestId,
    decision,
    ...(note !== undefined ? { note } : {}),
  });
  if (res.success) {
    revalidatePath("/teacher/attendance");
    revalidatePath("/teacher/dashboard");
  }
  return res;
}
