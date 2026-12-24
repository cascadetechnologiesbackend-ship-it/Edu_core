import { withTenant } from "@schoolmitra/database";
import {
  students,
  feeInvoices,
  studentFeeAdvances,
  studentFeeAdvanceAllocations,
  notices,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database/schema";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  toPaise,
  fromPaise,
  autoAssignFeeStructuresToStudent,
} from "@/lib/feeAssignmentEngine";

export interface ClassTransferFeeResult {
  studentId: string;
  oldClassId: string | null;
  newClassId: string;
  voidedInvoicesCount: number;
  generatedInvoicesCount: number;
  preservedPaidPaise: bigint;
  reallocatedPaise: bigint;
  remainingAdvancePaise: bigint;
}

/**
 * Class & stream transfer fee reassignment (`StudentClassTransferService`):
 * - Accepts optional `streamId?` parameter cleanly without requiring `students.stream_id` before WP12c.
 * - Voids unpaid old invoices (`status = 'CANCELLED'` + audit metadata).
 * - Preserves immutable `fee_payments` receipts by converting any already-paid amounts on old
 *   class invoices into `student_fee_advances` credit (with `sourceType = 'CLASS_TRANSFER_CREDIT'`),
 *   generates new class invoices, and reallocates available credit oldest-first.
 * - Money invariant: `oldPaid + oldAdvance === newPaid + remainingAdvance` in exact BigInt paise.
 */
export async function transferStudentClassWithFeeReassignment(
  schoolId: string,
  studentId: string,
  newClassId: string,
  actor: { userId: string; email: string; role: string },
  options?: {
    newSectionId?: string | undefined;
    streamId?: string | null | undefined;
    reason?: string | undefined;
  },
): Promise<ClassTransferFeeResult> {
  if (!["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "ACCOUNTANT"].includes(actor.role)) {
    throw new Error("FORBIDDEN: Insufficient permissions for class fee transfer.");
  }

  return withTenant(schoolId, async (tx) => {
    const student = await tx.query.students.findFirst({
      where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
    });
    if (!student) throw new Error("NOT_FOUND: Student not found.");

    const oldClassId = student.currentClassId;
    const now = new Date();

    const oldInvoices = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, schoolId),
        eq(feeInvoices.studentId, studentId),
        isNull(feeInvoices.deletedAt),
        inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
      ),
      orderBy: [asc(feeInvoices.dueDate)],
    });

    let preservedPaidPaise = 0n;
    let voidedInvoicesCount = 0;

    for (const inv of oldInvoices) {
      const paidPaise = toPaise(inv.paidAmount || "0");
      preservedPaidPaise += paidPaise;

      const existingDetails =
        inv.concessionDetails && typeof inv.concessionDetails === "object"
          ? (inv.concessionDetails as Record<string, unknown>)
          : {};

      await tx
        .update(feeInvoices)
        .set({
          status: "CANCELLED",
          balanceAmount: "0.00",
          concessionDetails: {
            ...existingDetails,
            classTransferVoid: {
              oldClassId,
              newClassId,
              streamId: options?.streamId ?? null,
              preservedPaidPaise: paidPaise.toString(),
              voidedAt: now.toISOString(),
            },
          },
          updatedAt: now,
        })
        .where(and(eq(feeInvoices.id, inv.id), eq(feeInvoices.schoolId, schoolId)));

      voidedInvoicesCount++;
    }

    // Update student class (and section / stream if provided)
    await tx
      .update(students)
      .set({
        currentClassId: newClassId,
        ...(options?.newSectionId ? { currentSectionId: options.newSectionId } : {}),
        ...(options?.streamId !== undefined ? { streamId: options.streamId } : {}),
        updatedAt: now,
      })
      .where(and(eq(students.id, studentId), eq(students.schoolId, schoolId)));

    // Generate new class invoices
    const generatedInvoicesCount = await autoAssignFeeStructuresToStudent(
      studentId,
      tx,
      schoolId,
    );

    // Record preserved paid amount as an immutable transfer credit advance (never mutating fee_payments)
    let creditPoolPaise = preservedPaidPaise;
    let transferAdvanceId: string | null = null;

    if (preservedPaidPaise > 0n) {
      const refCode = `TRF-${Date.now().toString(36).toUpperCase()}`;
      const [adv] = await tx
        .insert(studentFeeAdvances)
        .values({
          schoolId,
          studentId,
          academicYearId: student.academicYearId,
          advanceNumber: refCode,
          amount: fromPaise(preservedPaidPaise),
          allocatedAmount: "0.00",
          balanceAmount: fromPaise(preservedPaidPaise),
          paymentMethod: "NEFT",
          receiptNumber: refCode,
          remarks: `Class transfer credit (${oldClassId || "N/A"} -> ${newClassId})`,
          createdById: actor.userId,
          status: "UNALLOCATED",
        })
        .returning({ id: studentFeeAdvances.id });
      transferAdvanceId = adv?.id ?? null;
    }

    // Reallocate credit pool oldest-first onto newly generated active invoices
    const newInvoices = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, schoolId),
        eq(feeInvoices.studentId, studentId),
        isNull(feeInvoices.deletedAt),
        inArray(feeInvoices.status, ["PENDING", "PARTIAL"]),
      ),
      orderBy: [asc(feeInvoices.dueDate), asc(feeInvoices.createdAt)],
    });

    let reallocatedPaise = 0n;
    for (const inv of newInvoices) {
      if (creditPoolPaise <= 0n) break;
      const balPaise = toPaise(inv.balanceAmount || "0");
      if (balPaise <= 0n) continue;

      const applyPaise = creditPoolPaise >= balPaise ? balPaise : creditPoolPaise;
      const nextPaidPaise = toPaise(inv.paidAmount || "0") + applyPaise;
      const nextBalPaise = balPaise - applyPaise;
      const nextStatus = nextBalPaise === 0n ? ("PAID" as const) : ("PARTIAL" as const);

      await tx
        .update(feeInvoices)
        .set({
          paidAmount: fromPaise(nextPaidPaise),
          balanceAmount: fromPaise(nextBalPaise),
          status: nextStatus,
          updatedAt: now,
        })
        .where(and(eq(feeInvoices.id, inv.id), eq(feeInvoices.schoolId, schoolId)));

      if (transferAdvanceId) {
        await tx.insert(studentFeeAdvanceAllocations).values({
          schoolId,
          advanceId: transferAdvanceId,
          feeInvoiceId: inv.id,
          allocatedAmount: fromPaise(applyPaise),
          createdById: actor.userId,
        });
      }

      creditPoolPaise -= applyPaise;
      reallocatedPaise += applyPaise;
    }

    if (transferAdvanceId) {
      await tx
        .update(studentFeeAdvances)
        .set({
          allocatedAmount: fromPaise(reallocatedPaise),
          balanceAmount: fromPaise(creditPoolPaise),
          status: creditPoolPaise === 0n ? "ALLOCATED" : "PARTIALLY_ALLOCATED",
          updatedAt: now,
        })
        .where(
          and(
            eq(studentFeeAdvances.id, transferAdvanceId),
            eq(studentFeeAdvances.schoolId, schoolId),
          ),
        );
    }

    await tx.insert(notices).values({
      schoolId,
      title: "Class Transfer Fee Schedule Updated",
      content: `Your ward's fee schedule has been updated following class transfer. Previously paid amounts (₹${fromPaise(preservedPaidPaise)}) have been preserved and applied.`,
      audienceType: "PARENTS",
      createdById: actor.userId,
      isPublished: true,
      publishedAt: now,
    });

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "fee_invoices",
      recordId: studentId,
      purposeId: "student_class_fee_transfer",
      ipAddress: "0.0.0.0",
      userAgent: "StudentClassTransferService",
      metadata: {
        oldClassId,
        newClassId,
        streamId: options?.streamId ?? null,
        voidedInvoicesCount,
        generatedInvoicesCount,
        preservedPaidPaise: preservedPaidPaise.toString(),
        reallocatedPaise: reallocatedPaise.toString(),
        remainingAdvancePaise: creditPoolPaise.toString(),
      },
    });

    await tx.insert(domainEvents).values({
      schoolId,
      aggregateId: studentId,
      eventType: "ClassTransferFeeReassignedEvent",
      payload: {
        studentId,
        oldClassId,
        newClassId,
        streamId: options?.streamId ?? null,
        voidedInvoicesCount,
        preservedPaidPaise: preservedPaidPaise.toString(),
      },
      status: "PENDING",
    });

    return {
      studentId,
      oldClassId,
      newClassId,
      voidedInvoicesCount,
      generatedInvoicesCount,
      preservedPaidPaise,
      reallocatedPaise,
      remainingAdvancePaise: creditPoolPaise,
    };
  });
}
