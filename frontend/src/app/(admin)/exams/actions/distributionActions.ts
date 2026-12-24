"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";
import type { GenerateDistributionsResult } from "@/types/exams";

export async function generateDistributionsAction(input: {
  examId: string;
  classIds?: string[] | undefined;
  previewOnly?: boolean | undefined;
}): Promise<GenerateDistributionsResult> {
  const result = await serverTrpcMutation<GenerateDistributionsResult>(
    "exams.generateDistributions",
    input,
  );
  if (!input.previewOnly && result.success) {
    revalidatePath("/exams/manage");
    revalidatePath("/exams/schedule");
    revalidatePath("/exams/marks");
  }
  return result;
}

export async function previewDistributionsAction(input: {
  examId: string;
  classIds?: string[] | undefined;
}): Promise<GenerateDistributionsResult> {
  return await serverTrpcMutation<GenerateDistributionsResult>(
    "exams.previewDistributions",
    input,
  );
}
