"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export interface SingleMarkEntryInput {
  studentId: string;
  marksObtained: number | null;
  componentId?: string | null;
  isAbsent?: boolean;
  isMedicalExempt?: boolean;
  remarks?: string | null;
}

export async function saveMarkEntries(input: {
  examId: string;
  classId: string;
  sectionId?: string | null;
  subjectId: string;
  entries: SingleMarkEntryInput[];
}) {
  const res = await serverTrpcMutation<any>("exams.saveMarkEntries", input);
  if (res?.success) {
    try {
      revalidatePath("/exams/marks");
      revalidatePath("/teacher/grading");
    } catch {}
  }
  return res;
}

export async function approveMarks(input: {
  examId: string;
  classId: string;
  sectionId?: string | null;
  subjectId: string;
  reason: string;
}) {
  const res = await serverTrpcMutation<any>("exams.approveMarks", input);
  if (res?.success) {
    try {
      revalidatePath("/exams/marks");
      revalidatePath("/teacher/grading");
      revalidatePath("/principal/dashboard");
    } catch {}
  }
  return res;
}

export async function lockMarks(input: {
  examId: string;
  classId: string;
  sectionId?: string | null;
  subjectId: string;
  reason: string;
}) {
  const res = await serverTrpcMutation<any>("exams.lockMarks", input);
  if (res?.success) {
    try {
      revalidatePath("/exams/marks");
      revalidatePath("/teacher/grading");
      revalidatePath("/principal/dashboard");
    } catch {}
  }
  return res;
}

export async function unlockMarks(input: {
  examId: string;
  classId: string;
  sectionId?: string | null;
  subjectId: string;
  reason: string;
}) {
  const res = await serverTrpcMutation<any>("exams.unlockMarks", input);
  if (res?.success) {
    try {
      revalidatePath("/exams/marks");
      revalidatePath("/teacher/grading");
      revalidatePath("/principal/dashboard");
    } catch {}
  }
  return res;
}

export async function returnMarksForRevision(input: {
  examId: string;
  classId: string;
  sectionId?: string | null;
  subjectId: string;
  reason: string;
}) {
  const res = await serverTrpcMutation<any>("exams.returnMarksForRevision", input);
  if (res?.success) {
    try {
      revalidatePath("/exams/marks");
      revalidatePath("/teacher/grading");
      revalidatePath("/principal/dashboard");
    } catch {}
  }
  return res;
}
