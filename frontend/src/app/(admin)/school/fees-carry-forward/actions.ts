"use server";

import { withTenant } from "@/db";
import { feeInvoices } from "@/db/schema";
import { eq, and, gt, inArray, isNull } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { logFeeAuditEvent } from "@/lib/auditLogger";
import { createCarryForwardEntryAndInvoice } from "@schoolmitra/backend/lib/feeCarryForwardService";
import { invalidateFinanceOnPayment } from "@/lib/financeCache";
import { safeRevalidateFinancePaths } from "@/lib/onlinePaymentSettlementService";

function toPaise(val: number | string | null | undefined): number {
  const n = typeof val === "string" ? parseFloat(val) : Number(val ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function fromPaise(paise: number): string {
  return (paise / 100).toFixed(2);
}

export async function processFeesCarryForward(payload: {
  fromAcademicYearId: string;
  toAcademicYearId: string;
  studentIds: string[];
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const { fromAcademicYearId, toAcademicYearId, studentIds } = payload;

  if (!fromAcademicYearId || !toAcademicYearId || !studentIds.length) {
    throw new Error("Invalid parameters for fee carry forward.");
  }

  if (fromAcademicYearId === toAcademicYearId) {
    throw new Error("Source and target academic years cannot be identical.");
  }

  let processedCount = 0;
  const createdInvoiceIds: string[] = [];

  await withTenant(school.id, async (tx) => {
    const pendingInvoices = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, school.id),
        eq(feeInvoices.academicYearId, fromAcademicYearId),
        gt(feeInvoices.balanceAmount, "0"),
        inArray(feeInvoices.studentId, studentIds),
        isNull(feeInvoices.deletedAt),
      ),
    });

    // Group pending dues by student in integer paise
    const studentDuesPaiseMap = new Map<string, number>();
    for (const inv of pendingInvoices) {
      if (inv.status === "CANCELLED" || inv.status === "WAIVED") continue;
      const currentPaise = studentDuesPaiseMap.get(inv.studentId) || 0;
      const invPaise = toPaise(inv.balanceAmount);
      if (invPaise > 0) {
        studentDuesPaiseMap.set(inv.studentId, currentPaise + invPaise);
      }
    }

    for (const studentId of Array.from(new Set(studentIds))) {
      const duePaise = studentDuesPaiseMap.get(studentId) || 0;
      if (duePaise <= 0) continue;

      const cfRes = await createCarryForwardEntryAndInvoice({
        schoolId: school.id,
        studentId,
        fromAcademicYearId,
        toAcademicYearId,
        duePaise,
        actorUserId: ctx.userId,
        tx,
      });

      if (!cfRes.created || !cfRes.carryRecord) continue;

      if (cfRes.openingInvoice?.id) {
        createdInvoiceIds.push(cfRes.openingInvoice.id);
      }

      const dueAmountStr = fromPaise(duePaise);
      await logFeeAuditEvent(tx, {
        schoolId: school.id,
        action: "FEE_CARRIED_FORWARD",
        entityType: "FEE_CARRY_FORWARD",
        entityId: cfRes.carryRecord.id,
        previousData: { dueAmount: dueAmountStr, fromAcademicYearId },
        newData: {
          openingInvoiceId: cfRes.openingInvoice?.id,
          invNumber: cfRes.openingInvoice?.invoiceNumber,
          toAcademicYearId,
        },
        reason: `Rolled forward pending balance ₹${dueAmountStr} from session ${fromAcademicYearId} to ${toAcademicYearId}`,
        performedById: ctx.userId,
      });

      processedCount++;
    }
  });

  await invalidateFinanceOnPayment(school.id, createdInvoiceIds);
  safeRevalidateFinancePaths();
  return { success: true, count: processedCount };
}
