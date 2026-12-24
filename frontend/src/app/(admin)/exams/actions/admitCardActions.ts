"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function saveAdmitCardSettings(input: {
  examId: string;
  downloadStartDate: string;
  downloadEndDate: string;
  feeLockMode: "OFF" | "SOFT" | "HARD" | "SOFT_WARNING" | "HARD_LOCK";
  feeThresholdAmount: number;
  attendanceLockMode?: "OFF" | "SOFT" | "HARD";
  minAttendancePct?: number;
  excludeHeldFromSeating?: boolean;
  instructions?: string;
  examCentre?: string;
  reportingTime?: string;
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    message?: string;
  }>("exams.saveAdmitCardSettings", input);
  if (res.success) {
    revalidatePath("/exams/admit-cards");
    revalidatePath("/portal/admit-cards");
  }
  return res;
}

export async function toggleAdmitCardHold(input: {
  examId: string;
  studentId: string;
  isHeld: boolean;
  holdCategory?: "FEE_DUES" | "ATTENDANCE_BELOW_75" | "OTHER";
  holdReason?: string;
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    message?: string;
  }>("exams.toggleAdmitCardHold", input);
  if (res.success) {
    revalidatePath("/exams/admit-cards");
    revalidatePath("/portal/admit-cards");
  }
  return res;
}

export async function releaseAdmitCardHold(input: {
  examId: string;
  studentId: string;
  holdCategory?: "FEE_DUES" | "ATTENDANCE_BELOW_75" | "OTHER";
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    message?: string;
  }>("exams.releaseAdmitCardHold", input);
  if (res.success) {
    revalidatePath("/exams/admit-cards");
    revalidatePath("/portal/admit-cards");
  }
  return res;
}
