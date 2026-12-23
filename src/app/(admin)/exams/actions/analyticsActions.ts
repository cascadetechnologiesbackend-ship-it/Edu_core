"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export async function generateMeritList(examId: string, classId: string) {
  const res = await serverTrpcMutation<any>("exams.generateMeritList", {
    examId,
    classId,
  });
  if (res?.success) {
    revalidatePath("/exams/analytics");
    revalidatePath("/exams/report-cards");
    revalidatePath("/exams/results");
  }
  return res;
}

export async function generateRankSheet(examId: string, classId: string) {
  return await serverTrpcQuery<any>("exams.generateRankSheet", {
    examId,
    classId,
  });
}

export async function exportCohortAnalytics(setupId: string, classId?: string) {
  return await serverTrpcQuery<any>("exams.exportCohortAnalytics", {
    setupId,
    ...(classId ? { classId } : {}),
  });
}
