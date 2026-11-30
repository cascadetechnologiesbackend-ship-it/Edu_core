"use server";

import { withTenant } from "@/db";
import { feeDueSlips, feeInvoices } from "@/db/schema";
import { eq, and, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import crypto from "crypto";

export async function createDueSlipBatch(formData: FormData) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
    const school = await requireSchool(ctx);

    const classId = (formData.get("classId") as string) || null;
    const academicYearId = formData.get("academicYearId") as string;

    if (!academicYearId) {
      return { success: false, message: "Academic Year is required" };
    }

    const batchNumber = `SLIP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    const slipCount = await withTenant(school.id, async (tx) => {
      const pendingInvoices = await tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, school.id),
          eq(feeInvoices.academicYearId, academicYearId),
          inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
        ),
        with: {
          student: {
            columns: { currentClassId: true },
          },
        },
      });

      const filtered =
        classId && classId !== "ALL"
          ? pendingInvoices.filter((inv) => inv.student?.currentClassId === classId)
          : pendingInvoices;

      await tx.insert(feeDueSlips).values({
        schoolId: school.id,
        batchNumber,
        classId: classId === "ALL" ? null : classId,
        academicYearId,
        slipCount: filtered.length,
        status: "GENERATED",
        generatedById: ctx.userId,
      });

      return filtered.length;
    });

    revalidatePath("/school/generate-due-slip");
    revalidatePath("/school/due-slip-history");

    return {
      success: true,
      message: `Batch #${batchNumber} generated with ${slipCount} demand slips!`,
      batchNumber,
      slipCount,
    };
  } catch (error: any) {
    return { success: false, message: error.message };
  }
}
