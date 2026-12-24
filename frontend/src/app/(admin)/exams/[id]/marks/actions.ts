"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function saveMarkEntries(input: {
  examId: string;
  entries: Array<{
    studentId: string;
    subjectId: string;
    marksObtained: number | null;
    maxMarks: number;
    isAbsent: boolean;
    isMedicalExempt: boolean;
  }>;
}) {
  const res = await serverTrpcMutation<{ success: boolean; message: string }>(
    "exams.saveSimpleMarkEntries",
    input,
  );
  if (res?.success) revalidatePath(`/exams/${input.examId}/marks`);
  return res;
}
