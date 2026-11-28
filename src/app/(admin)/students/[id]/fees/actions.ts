"use server";

import { db } from "@/db";
import {
  admissionApplications,
  students,
} from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { autoAssignFeeStructuresToStudent } from "@/lib/feeAssignmentEngine";

function safeRevalidate(path: string) {
  try {
    revalidatePath(path);
  } catch {}
}

export async function generateInvoicesForStudent(studentId: string) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);

    const student = await db.query.students.findFirst({
      where: and(
        eq(students.id, studentId),
        eq(students.schoolId, school.id),
      ),
    });

    if (!student) return { success: false, message: "Student not found in this school" };
    if (!student.currentClassId)
      return { success: false, message: "Student is not assigned to a class" };

    let prorationContext: { joiningDate: string } | undefined;
    if (student.admissionApplicationId && student.effectiveFromDate) {
      const app = await db.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, student.admissionApplicationId),
          eq(admissionApplications.schoolId, school.id),
        ),
        columns: { isMidYear: true },
      });
      if (app?.isMidYear) {
        prorationContext = { joiningDate: String(student.effectiveFromDate) };
      }
    }

    const generatedCount = await autoAssignFeeStructuresToStudent(
      student.id,
      undefined,
      school.id,
      prorationContext,
    );

    safeRevalidate(`/students/${studentId}/fees`);
    safeRevalidate(`/students/${studentId}`);
    safeRevalidate("/school/collect-fees");
    safeRevalidate("/school/due-fees");

    if (generatedCount === 0) {
      return {
        success: true,
        message: "No missing fee bills to generate. Ledger is up to date.",
      };
    }
    return {
      success: true,
      message: `Successfully generated ${generatedCount} missing fee bill(s)${prorationContext ? " (mid-year prorated)" : ""}.`,
    };
  } catch (error: any) {
    console.error("Action Error (generateInvoicesForStudent):", error);
    return { success: false, message: error.message || "An error occurred" };
  }
}
