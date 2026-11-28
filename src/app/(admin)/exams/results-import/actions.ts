"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  commitBoardResultImport,
  parseBoardResultFile,
  stageBoardResultImport,
} from "@schoolmitra/backend/lib/boardResultImportService";

export async function uploadBoardResultFileAction(formData: FormData) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "EXAM_COORDINATOR",
    ] as const);
    const school = await requireSchool(ctx);
    const academicYearId = String(formData.get("academicYearId") || "");
    const classId = String(formData.get("classId") || "");
    const file = formData.get("file") as File | null;
    if (!academicYearId || !classId || !file) {
      throw new Error("Select academic year, class, and result file.");
    }
    const buf = Buffer.from(await file.arrayBuffer());
    const parsed = await parseBoardResultFile(buf, file.name);
    const staged = await stageBoardResultImport(
      school.id,
      academicYearId,
      classId,
      file.name,
      parsed,
    );
    revalidatePath("/exams/results-import");
    return {
      success: true as const,
      importId: staged?.id,
      rowCount: parsed.length,
    };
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
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);
    const res = await commitBoardResultImport(
      school.id,
      input.importId,
      input.board,
      input.gradeNumber,
      {
        userId: ctx.userId,
        email: ctx.email || "principal@schoolmitra.internal",
        role: ctx.role,
      },
    );
    revalidatePath("/exams/results-import");
    return { success: true as const, ...res };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to commit board results",
    };
  }
}
