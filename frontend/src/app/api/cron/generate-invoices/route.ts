import { db, withPlatformContext, withTenant } from "@/db";
import { academicYears, students } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { withCronAuth } from "@/lib/apiAuth";
import { autoAssignFeeStructuresToStudent } from "@/lib/feeAssignmentEngine";
import { recordWorkerHeartbeat } from "@schoolmitra/backend/workers/financeAutomation";

export const dynamic = "force-dynamic";

export const POST = withCronAuth(async () => {
  await recordWorkerHeartbeat("generate-invoices", "RUNNING").catch(() => {});

  try {
    const allSchools = await withPlatformContext<Array<{ id: string; name: string }>>(
      (tx: any) =>
        tx.query.schools.findMany({
          columns: { id: true, name: true },
        }),
    );

    let totalInvoicesGenerated = 0;
    let processedSchools = 0;

    for (const school of allSchools) {
      const countForSchool = await withTenant(school.id, async (tx) => {
        const activeYear = await tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, school.id),
            eq(academicYears.isActive, true),
          ),
          columns: { id: true },
        });
        if (!activeYear) return null;

        const activeStudents = await tx.query.students.findMany({
          where: and(
            eq(students.schoolId, school.id),
            eq(students.isActive, true),
          ),
          columns: { id: true, currentClassId: true },
        });

        let generated = 0;
        for (const student of activeStudents) {
          if (!student.currentClassId) continue;
          generated += await autoAssignFeeStructuresToStudent(
            student.id,
            tx,
            school.id,
          );
        }
        return generated;
      });

      if (countForSchool !== null) {
        totalInvoicesGenerated += countForSchool;
        processedSchools++;
      }
    }

    await recordWorkerHeartbeat("generate-invoices", "IDLE").catch(() => {});

    return NextResponse.json({
      success: true,
      message: `Generated ${totalInvoicesGenerated} invoices across ${processedSchools} schools.`,
      data: {
        schoolsProcessed: processedSchools,
        invoicesGenerated: totalInvoicesGenerated,
      },
    });
  } catch (err) {
    await recordWorkerHeartbeat("generate-invoices", "FAILED").catch(() => {});
    throw err;
  }
});
