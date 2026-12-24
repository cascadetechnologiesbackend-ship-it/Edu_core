"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";
import type { PrincipalConsoleMetrics } from "@/types/principal";

export async function getPrincipalDashboardMetricsAction(): Promise<{
  success: boolean;
  metrics: PrincipalConsoleMetrics | null;
  error?: string;
}> {
  try {
    const res = await serverTrpcQuery<{
      success: boolean;
      schoolName: string;
      metrics: PrincipalConsoleMetrics;
    }>("principal.getDashboardMetrics");
    return {
      success: true,
      metrics: res.metrics,
    };
  } catch (err: any) {
    return {
      success: false,
      metrics: null,
      error: err?.message || "Failed to load principal metrics",
    };
  }
}

export async function approvePendingMarksAction(input: {
  examId: string;
  classId: string;
  subjectId: string;
  reason?: string;
}) {
  const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
    "principal.approvePendingMarks",
    input,
  );
  if (res.success) {
    revalidatePath("/principal/dashboard");
    revalidatePath("/exams");
  }
  return res;
}

export async function returnPendingMarksAction(input: {
  examId: string;
  classId: string;
  subjectId: string;
  reason: string;
}) {
  const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
    "principal.returnPendingMarks",
    input,
  );
  if (res.success) {
    revalidatePath("/principal/dashboard");
    revalidatePath("/exams");
  }
  return res;
}

export async function decideStaffLeaveAction(input: {
  leaveRequestId: string;
  decision: "APPROVE" | "REJECT";
  reason?: string;
}) {
  try {
    const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
      "principal.decideStaffLeave",
      input,
    );
    if (res.success) {
      revalidatePath("/principal/dashboard");
      revalidatePath("/hr");
    }
    return res;
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to update staff leave." };
  }
}

export async function decideStudentLeaveAction(input: {
  leaveRequestId: string;
  decision: "APPROVE" | "REJECT";
  note?: string;
}) {
  try {
    const res = await serverTrpcMutation<{ success: boolean; error?: string }>(
      "principal.decideStudentLeave",
      input,
    );
    if (res.success) {
      revalidatePath("/principal/dashboard");
      revalidatePath("/attendance");
    }
    return res;
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to update student leave." };
  }
}
