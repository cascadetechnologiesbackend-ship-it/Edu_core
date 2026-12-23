"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function lockExam(examId: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    message?: string;
  }>("exams.lockExam", { examId });
  if (res.success) {
    revalidatePath("/exams/dashboard");
    revalidatePath("/exams/manage");
    revalidatePath("/exams");
  }
  return res;
}

export async function unlockExam(examId: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    message?: string;
  }>("exams.unlockExam", { examId });
  if (res.success) {
    revalidatePath("/exams/dashboard");
    revalidatePath("/exams/manage");
    revalidatePath("/exams");
  }
  return res;
}

export async function generateMeritList(examId: string, classId: string) {
  const { generateMeritList: genMerit } = await import(
    "./actions/analyticsActions"
  );
  return genMerit(examId, classId);
}
