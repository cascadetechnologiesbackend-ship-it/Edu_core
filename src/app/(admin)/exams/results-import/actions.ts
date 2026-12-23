"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function uploadBoardResultFileAction(formData: FormData) {
  try {
    const academicYearId = String(formData.get("academicYearId") || "");
    const classId = String(formData.get("classId") || "");
    const file = formData.get("file") as File | null;
    if (!academicYearId || !classId || !file) {
      throw new Error("Select academic year, class, and result file.");
    }
    const fileBase64 = Buffer.from(await file.arrayBuffer()).toString("base64");
    const res = await serverTrpcMutation<
      | { success: true; importId: string; rowCount: number }
      | { success: false; error: string }
    >("exams.uploadBoardResultFile", {
      academicYearId,
      classId,
      fileName: file.name,
      fileBase64,
    });
    if (res.success) revalidatePath("/exams/results-import");
    return res;
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to parse result file",
    };
  }
}

export async function commitBoardResultImportAction(input: {
  importId: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  gradeNumber: number;
}) {
  const res = await serverTrpcMutation<
    | {
        success: true;
        committedCount: number;
        compartmentFlaggedCount: number;
      }
    | { success: false; error: string }
  >("exams.commitBoardResultImport", input);
  if (res.success) revalidatePath("/exams/results-import");
  return res;
}
