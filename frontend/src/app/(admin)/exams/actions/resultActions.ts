"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export async function createReportCardSetup(input: {
  academicYearId: string;
  name: string;
  examWeightages: Array<{ examId: string; weightPercent: number }>;
  layout?: Record<string, unknown>;
}) {
  const res = await serverTrpcMutation<any>("exams.createReportCardSetup", input);
  if (res?.success) revalidatePath("/exams/results");
  return res;
}

export async function publishResults(setupId: string) {
  const res = await serverTrpcMutation<any>("exams.publishResults", { setupId });
  if (res?.success) {
    revalidatePath("/exams/results");
    revalidatePath("/exams/report-cards");
    revalidatePath("/exams/report-cards/settings");
    revalidatePath("/portal/results");
    revalidatePath("/portal/report-cards");
  }
  return res;
}

export async function configureResultSettings(input: {
  setupId: string;
  withholdAll?: boolean;
  releaseAt?: string | null;
  feeLockMode: "OFF" | "SOFT" | "HARD" | "SOFT_WARNING" | "HARD_LOCK";
  feeLockThresholdAmount: number;
  publicLookupEnabled?: boolean;
  publicToppersEnabled?: boolean;
  smsNotificationsEnabled?: boolean;
}) {
  const res = await serverTrpcMutation<any>("exams.configureResultSettings", input);
  if (res?.success) {
    revalidatePath("/exams/results");
    revalidatePath("/exams/report-cards");
    revalidatePath("/exams/report-cards/settings");
    revalidatePath("/portal/results");
    revalidatePath("/portal/report-cards");
  }
  return res;
}

export async function setResultHold(input: {
  setupId: string;
  studentId: string;
  isHeld: boolean;
  reason?: string;
}) {
  const res = await serverTrpcMutation<any>("exams.setResultHold", input);
  if (res?.success) {
    revalidatePath("/exams/results");
    revalidatePath("/exams/report-cards");
    revalidatePath("/exams/report-cards/settings");
    revalidatePath("/portal/results");
    revalidatePath("/portal/report-cards");
  }
  return res;
}

export async function generateResultSnapshots(setupId: string, classId: string) {
  const res = await serverTrpcMutation<any>("exams.generateResultSnapshots", {
    setupId,
    classId,
  });
  if (res?.success) {
    revalidatePath("/exams/results");
    revalidatePath("/exams/report-cards");
    revalidatePath("/portal/results");
    revalidatePath("/portal/report-cards");
  }
  return res;
}

export async function issueTopperCertificate(
  studentId: string,
  examId: string,
  rank: number,
  title?: string,
) {
  return await serverTrpcMutation<any>("exams.issueTopperCertificate", {
    studentId,
    examId,
    rank,
    ...(title ? { title } : {}),
  });
}

export async function generateMeritList(examId: string, classId: string) {
  const res = await serverTrpcMutation<any>("exams.generateMeritList", {
    examId,
    classId,
  });
  if (res?.success) {
    revalidatePath("/exams/results");
    revalidatePath("/exams/report-cards");
  }
  return res;
}

export async function retryFailedReportCardJob(jobId: string) {
  const res = await serverTrpcMutation<any>("exams.retryFailedReportCardJob", {
    jobId,
  });
  if (res?.success) revalidatePath("/exams/report-cards");
  return res;
}

export async function getReportCardJobDownloadUrl(jobId: string) {
  return await serverTrpcQuery<any>("exams.getReportCardJobDownloadUrl", {
    jobId,
  });
}

export async function recoverStuckReportCardJobs() {
  const res = await serverTrpcMutation<any>("exams.recoverStuckReportCardJobs");
  if (res?.success) revalidatePath("/exams/report-cards");
  return res;
}
