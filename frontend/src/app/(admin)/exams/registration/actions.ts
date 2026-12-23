"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function runLocAuditAction(input: {
  academicYearId: string;
  classId: string;
  registrationType:
    | "CLASS_9_11_REG"
    | "CLASS_10_LOC"
    | "CLASS_12_LOC"
    | "CLASS_X_SECOND_BOARD"
    | "CLASS_XII_SUPPLEMENTARY"
    | "CHECKPOINT"
    | "DP";
}) {
  const res = await serverTrpcMutation<
    { success: true; count: number } | { success: false; error: string }
  >("exams.runLocAudit", input);
  if (res.success) revalidatePath("/exams/registration");
  return res;
}

export async function confirmBoardRollAction(input: {
  registrationId: string;
  boardRollNumber: string;
  overrideReason?: string;
}) {
  const res = await serverTrpcMutation<
    { success: true } | { success: false; error: string }
  >("exams.confirmBoardRoll", input);
  if (res.success) revalidatePath("/exams/registration");
  return res;
}
