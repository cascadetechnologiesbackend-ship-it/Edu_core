"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import {
  confirmBoardRegistration,
  runLocPreSubmissionAudit,
  type BoardRegistrationType,
} from "@schoolmitra/backend/lib/boardRegistrationService";
import { confirmBoardRegistrationSchema } from "@schoolmitra/validators";

export async function runLocAuditAction(input: {
  academicYearId: string;
  classId: string;
  registrationType: BoardRegistrationType;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "EXAM_COORDINATOR",
    ] as const);
    const school = await requireSchool(ctx);
    const rows = await runLocPreSubmissionAudit(
      school.id,
      input.academicYearId,
      input.classId,
      input.registrationType,
    );
    revalidatePath("/exams/registration");
    return { success: true as const, count: rows.length };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to run LOC audit",
    };
  }
}

export async function confirmBoardRollAction(input: {
  registrationId: string;
  boardRollNumber: string;
  overrideReason?: string;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "EXAM_COORDINATOR",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = confirmBoardRegistrationSchema.parse(input);
    await confirmBoardRegistration(
      school.id,
      parsed.registrationId,
      parsed.boardRollNumber,
      {
        userId: ctx.userId,
        email: ctx.email || "exams@schoolmitra.internal",
        role: ctx.role,
      },
      parsed.overrideReason,
    );
    revalidatePath("/exams/registration");
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to confirm roll number",
    };
  }
}
