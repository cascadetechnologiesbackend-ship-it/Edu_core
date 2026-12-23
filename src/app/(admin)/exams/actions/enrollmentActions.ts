"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";
import type { ClassEnrollmentMatrixResult } from "@/types/exams";

export async function getEnrollmentMatrixAction(
  classId: string,
): Promise<{ success: boolean; data?: ClassEnrollmentMatrixResult; error?: string }> {
  return await serverTrpcQuery("exams.getEnrollmentMatrix", { classId });
}

export async function assignStudentElectivesAction(
  studentId: string,
  assignments: { classSubjectId: string; isElectiveTaken: boolean }[],
): Promise<{ success: boolean; updatedCount?: number; error?: string }> {
  const res = await serverTrpcMutation<{
    success: boolean;
    updatedCount?: number;
    error?: string;
  }>("exams.assignStudentElectives", { studentId, assignments });
  if (res.success) {
    revalidatePath("/exams/setup/enrollments");
    revalidatePath("/exams/marks");
  }
  return res;
}

export async function bulkAssignSectionElectiveAction(
  sectionId: string,
  classSubjectId: string,
  studentIdsToEnroll: string[],
): Promise<{ success: boolean; updatedCount?: number; error?: string }> {
  const res = await serverTrpcMutation<{
    success: boolean;
    updatedCount?: number;
    error?: string;
  }>("exams.bulkAssignSectionElective", {
    sectionId,
    classSubjectId,
    studentIdsToEnroll,
  });
  if (res.success) {
    revalidatePath("/exams/setup/enrollments");
    revalidatePath("/exams/marks");
  }
  return res;
}

export async function runMandatoryBackfillAction(): Promise<{
  success: boolean;
  insertedCount?: number;
  error?: string;
}> {
  const res = await serverTrpcMutation<{
    success: boolean;
    insertedCount?: number;
    error?: string;
  }>("exams.runMandatoryBackfill");
  if (res.success) {
    revalidatePath("/exams/setup/enrollments");
    revalidatePath("/exams/marks");
  }
  return res;
}
