import { withTenant } from "@schoolmitra/database";
import {
  schools,
  students,
  classes,
  feeInvoices,
  feeInstallmentPlans,
  feeInstallmentItems,
  feeConcessions,
  rteReimbursementClaims,
  auditLogs,
} from "@schoolmitra/database/schema";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { decryptData } from "@/lib/encryption";
import { getCarriedFromYearIdsByStudent } from "@/lib/feeCarryForwardService";
import {
  toPaise,
  fromPaise,
  splitInvoiceIntoInstallmentsPaise,
  recalculateStudentInvoices,
} from "@/lib/feeAssignmentEngine";
import {
  DEFAULT_LATE_FEE_POLICY,
  lateFeePolicySchema,
  type LateFeePolicyInput,
  type CreateInstallmentPlanInput,
  type CreateConcessionRequestInput,
} from "@schoolmitra/validators";

const PRINCIPAL_ROLES = new Set(["PRINCIPAL", "SUPER_ADMIN"]);
const ADMIN_OR_ACCOUNTANT_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "ACCOUNTANT",
]);

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) ?? "";
  } catch {
    return "";
  }
}

export async function getLateFeePolicy(
  schoolId: string,
  tx?: any,
): Promise<LateFeePolicyInput> {
  const run = async (exec: any) => {
    const row = await exec.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { featureFlags: true },
    });
    const flags =
      row?.featureFlags && typeof row.featureFlags === "object"
        ? (row.featureFlags as Record<string, unknown>)
        : {};
    const parsed = lateFeePolicySchema.safeParse(flags.lateFeePolicy ?? {});
    return parsed.success ? parsed.data : DEFAULT_LATE_FEE_POLICY;
  };

  if (tx) return run(tx);
  return withTenant(schoolId, run);
}

export async function updateLateFeePolicy(
  schoolId: string,
  input: LateFeePolicyInput,
  actor: { userId: string; email: string; role: string },
) {
  if (!ADMIN_OR_ACCOUNTANT_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Insufficient permissions to update late fee policy.");
  }

  const parsed = lateFeePolicySchema.safeParse(input);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid late fee policy");
  }

  return withTenant(schoolId, async (tx) => {
    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { id: true, featureFlags: true },
    });
    if (!school) throw new Error("NOT_FOUND: School not found.");

    const currentFlags =
      school.featureFlags && typeof school.featureFlags === "object"
        ? (school.featureFlags as Record<string, unknown>)
        : {};

    await tx
      .update(schools)
      .set({
        featureFlags: {
          ...currentFlags,
          lateFeePolicy: parsed.data,
        },
        updatedAt: new Date(),
      })
      .where(eq(schools.id, schoolId));

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "schools",
      recordId: schoolId,
      purposeId: "fee_late_policy_update",
      ipAddress: "0.0.0.0",
      userAgent: "FeeHardeningService",
      metadata: { lateFeePolicy: parsed.data },
    });

    return parsed.data;
  });
}

export async function createInstallmentPlan(
  schoolId: string,
  input: CreateInstallmentPlanInput,
  actor: { userId: string; email: string; role: string },
) {
  if (!ADMIN_OR_ACCOUNTANT_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Insufficient permissions to create installment plan.");
  }
  if (input.dueDates.length !== input.totalInstallments) {
    throw new Error("INVALID_INPUT: dueDates count must match totalInstallments.");
  }

  return withTenant(schoolId, async (tx) => {
    const invoice = await tx.query.feeInvoices.findFirst({
      where: and(
        eq(feeInvoices.id, input.invoiceId),
        eq(feeInvoices.schoolId, schoolId),
        eq(feeInvoices.studentId, input.studentId),
      ),
    });
    if (!invoice) throw new Error("NOT_FOUND: Invoice not found.");

    const balancePaise = toPaise(invoice.balanceAmount || "0");
    if (balancePaise <= 0n) {
      throw new Error("CONFLICT: Invoice has zero remaining balance.");
    }

    const requiresPrincipalApproval = input.totalInstallments > 3;
    const status = requiresPrincipalApproval ? "PENDING_APPROVAL" : "ACTIVE";
    const splitPaise = splitInvoiceIntoInstallmentsPaise(
      balancePaise,
      input.totalInstallments,
    );

    const [plan] = await tx
      .insert(feeInstallmentPlans)
      .values({
        schoolId,
        academicYearId: invoice.academicYearId,
        studentId: invoice.studentId,
        invoiceId: invoice.id,
        totalInstallments: input.totalInstallments,
        status,
        createdById: actor.userId,
        approvedById: requiresPrincipalApproval ? null : actor.userId,
      })
      .returning();

    if (!plan) throw new Error("Failed to create installment plan.");

    const items = await tx
      .insert(feeInstallmentItems)
      .values(
        splitPaise.map((amtPaise, idx) => ({
          schoolId,
          planId: plan.id,
          sequenceNo: idx + 1,
          dueDate: input.dueDates[idx]!,
          amount: fromPaise(amtPaise),
          paidAmount: "0.00",
          status: "PENDING" as const,
        })),
      )
      .returning();

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "fee_installment_plans",
      recordId: plan.id,
      purposeId: "fee_installment_plan",
      ipAddress: "0.0.0.0",
      userAgent: "FeeHardeningService",
      metadata: {
        invoiceId: invoice.id,
        totalInstallments: input.totalInstallments,
        status,
      },
    });

    return { plan, items, requiresPrincipalApproval };
  });
}

export async function decideInstallmentPlan(
  schoolId: string,
  planId: string,
  decision: "APPROVE" | "REJECT",
  actor: { userId: string; email: string; role: string },
) {
  if (!PRINCIPAL_ROLES.has(actor.role)) {
    throw new Error(
      "FORBIDDEN: Only Principal or Super Admin may approve > 3 installment plans.",
    );
  }

  return withTenant(schoolId, async (tx) => {
    const plan = await tx.query.feeInstallmentPlans.findFirst({
      where: and(
        eq(feeInstallmentPlans.id, planId),
        eq(feeInstallmentPlans.schoolId, schoolId),
      ),
    });
    if (!plan) throw new Error("NOT_FOUND: Installment plan not found.");
    if (plan.status !== "PENDING_APPROVAL") {
      throw new Error(`CONFLICT: Plan is ${plan.status}, expected PENDING_APPROVAL.`);
    }

    const nextStatus = decision === "APPROVE" ? "ACTIVE" : "CANCELLED";
    const [updated] = await tx
      .update(feeInstallmentPlans)
      .set({
        status: nextStatus,
        approvedById: decision === "APPROVE" ? actor.userId : null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(feeInstallmentPlans.id, plan.id),
          eq(feeInstallmentPlans.schoolId, schoolId),
        ),
      )
      .returning();

    return updated;
  });
}

/**
 * Allocates a payment amount (in BigInt paise) across ACTIVE installment items
 * in oldest-first (`sequenceNo` asc) order. Marks plan COMPLETED when all items are PAID.
 */
export async function allocatePaymentToInstallmentsOldestFirst(
  schoolId: string,
  invoiceId: string,
  paymentPaise: bigint,
  tx: any,
): Promise<{ allocatedPaise: bigint; planCompleted: boolean }> {
  if (paymentPaise <= 0n) {
    return { allocatedPaise: 0n, planCompleted: false };
  }

  const activePlan = await tx.query.feeInstallmentPlans.findFirst({
    where: and(
      eq(feeInstallmentPlans.schoolId, schoolId),
      eq(feeInstallmentPlans.invoiceId, invoiceId),
      eq(feeInstallmentPlans.status, "ACTIVE"),
    ),
  });

  if (!activePlan) {
    return { allocatedPaise: 0n, planCompleted: false };
  }

  const items = await tx.query.feeInstallmentItems.findMany({
    where: and(
      eq(feeInstallmentItems.schoolId, schoolId),
      eq(feeInstallmentItems.planId, activePlan.id),
    ),
    orderBy: [asc(feeInstallmentItems.sequenceNo)],
  });

  let remaining = paymentPaise;
  let allocatedPaise = 0n;
  const now = new Date();
  let allPaid = true;

  for (const item of items) {
    const totalItemPaise = toPaise(item.amount);
    const alreadyPaidPaise = toPaise(item.paidAmount);
    const dueItemPaise = totalItemPaise - alreadyPaidPaise;

    if (dueItemPaise <= 0n) {
      continue;
    }

    if (remaining <= 0n) {
      allPaid = false;
      continue;
    }

    const applyPaise = remaining >= dueItemPaise ? dueItemPaise : remaining;
    const nextPaidPaise = alreadyPaidPaise + applyPaise;
    const nextStatus =
      nextPaidPaise >= totalItemPaise ? ("PAID" as const) : ("PARTIAL" as const);
    if (nextStatus !== "PAID") {
      allPaid = false;
    }

    await tx
      .update(feeInstallmentItems)
      .set({
        paidAmount: fromPaise(nextPaidPaise),
        status: nextStatus,
        updatedAt: now,
      })
      .where(
        and(
          eq(feeInstallmentItems.id, item.id),
          eq(feeInstallmentItems.schoolId, schoolId),
        ),
      );

    remaining -= applyPaise;
    allocatedPaise += applyPaise;
  }

  if (allPaid && items.length > 0) {
    await tx
      .update(feeInstallmentPlans)
      .set({ status: "COMPLETED", updatedAt: now })
      .where(
        and(
          eq(feeInstallmentPlans.id, activePlan.id),
          eq(feeInstallmentPlans.schoolId, schoolId),
        ),
      );
  }

  return { allocatedPaise, planCompleted: allPaid && items.length > 0 };
}

export async function requestFeeConcession(
  schoolId: string,
  input: CreateConcessionRequestInput,
  actor: { userId: string; email: string; role: string },
) {
  if (!ADMIN_OR_ACCOUNTANT_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Insufficient permissions to request fee concession.");
  }

  return withTenant(schoolId, async (tx) => {
    const now = new Date();
    const [created] = await tx
      .insert(feeConcessions)
      .values({
        schoolId,
        studentId: input.studentId,
        academicYearId: input.academicYearId,
        concessionType: input.concessionType,
        concessionCategory: input.concessionCategory,
        concessionName: input.concessionName,
        appliesTo: input.appliesTo,
        discountPercentage:
          input.discountPercentage !== null &&
          input.discountPercentage !== undefined
            ? String(input.discountPercentage)
            : null,
        discountAmount:
          input.discountAmount !== null && input.discountAmount !== undefined
            ? String(input.discountAmount)
            : null,
        approvalStatus: "PENDING_APPROVAL",
        requestedById: actor.userId,
        requestedAt: now,
        isActive: false,
      })
      .returning();

    if (!created) throw new Error("Failed to create concession request.");

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "fee_concessions",
      recordId: created.id,
      purposeId: "fee_concession_request",
      ipAddress: "0.0.0.0",
      userAgent: "FeeHardeningService",
      metadata: {
        studentId: input.studentId,
        concessionName: input.concessionName,
        approvalStatus: "PENDING_APPROVAL",
      },
    });

    return created;
  });
}

export async function decideFeeConcession(
  schoolId: string,
  concessionId: string,
  decision: "APPROVED" | "REJECTED",
  decisionNotes: string | undefined,
  actor: { userId: string; email: string; role: string },
) {
  if (!PRINCIPAL_ROLES.has(actor.role)) {
    throw new Error(
      "FORBIDDEN: Only Principal or Super Admin may approve or reject fee concessions.",
    );
  }

  return withTenant(schoolId, async (tx) => {
    const existing = await tx.query.feeConcessions.findFirst({
      where: and(
        eq(feeConcessions.id, concessionId),
        eq(feeConcessions.schoolId, schoolId),
      ),
    });
    if (!existing) throw new Error("NOT_FOUND: Concession not found.");
    if (existing.approvalStatus !== "PENDING_APPROVAL") {
      throw new Error(
        `CONFLICT: Concession is ${existing.approvalStatus}, expected PENDING_APPROVAL.`,
      );
    }

    const now = new Date();
    const [updated] = await tx
      .update(feeConcessions)
      .set({
        approvalStatus: decision,
        approvedById: decision === "APPROVED" ? actor.userId : null,
        approvedAt: decision === "APPROVED" ? now : null,
        decidedById: actor.userId,
        decidedAt: now,
        decisionNotes: decisionNotes ?? null,
        isActive: decision === "APPROVED",
        updatedAt: now,
      })
      .where(
        and(
          eq(feeConcessions.id, existing.id),
          eq(feeConcessions.schoolId, schoolId),
        ),
      )
      .returning();

    let recalculatedInvoices = 0;
    if (decision === "APPROVED" && existing.studentId) {
      recalculatedInvoices = await recalculateStudentInvoices(
        existing.studentId,
        tx,
        schoolId,
      );
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email || "system@schoolmitra.internal",
      userRole: actor.role,
      action: "WRITE",
      tableName: "fee_concessions",
      recordId: existing.id,
      purposeId: "fee_concession_decision",
      ipAddress: "0.0.0.0",
      userAgent: "FeeHardeningService",
      metadata: { decision, recalculatedInvoices, decisionNotes: decisionNotes ?? null },
    });

    return { concession: updated, recalculatedInvoices };
  });
}

/**
 * Returns non-PII-prohibited defaulter summary per class for admin export/follow-up.
 */
export async function getDefaulterList(schoolId: string, classId?: string) {
  return withTenant(schoolId, async (tx) => {
    const [invoices, studentRows, classRows, carriedFromYearsMap] =
      await Promise.all([
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, schoolId),
            isNull(feeInvoices.deletedAt),
            inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
          ),
        }),
        tx.query.students.findMany({
          where: and(
            eq(students.schoolId, schoolId),
            eq(students.isActive, true),
            ...(classId ? [eq(students.currentClassId, classId)] : []),
          ),
          columns: {
            id: true,
            admissionNumber: true,
            currentClassId: true,
            firstNameEncrypted: true,
            lastNameEncrypted: true,
          },
        }),
        tx.query.classes.findMany({
          where: eq(classes.schoolId, schoolId),
          columns: { id: true, displayName: true },
        }),
        getCarriedFromYearIdsByStudent(schoolId, tx),
      ]);

    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
    const studentMap = new Map(studentRows.map((s) => [s.id, s]));

    const nowMs = Date.now();
    const rows = [];
    for (const inv of invoices) {
      if (inv.dueDate && new Date(inv.dueDate).getTime() > nowMs) {
        continue;
      }
      if (
        inv.academicYearId &&
        carriedFromYearsMap.get(inv.studentId)?.has(inv.academicYearId)
      ) {
        continue;
      }
      const balPaise = toPaise(inv.balanceAmount);
      if (balPaise <= 0n) continue;
      const st = studentMap.get(inv.studentId);
      if (!st) continue;

      rows.push({
        invoiceId: inv.id,
        invoiceNumber: inv.invoiceNumber,
        studentId: st.id,
        admissionNumber: st.admissionNumber,
        studentName: `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim() || "Student",
        className: st.currentClassId ? classMap.get(st.currentClassId) || "—" : "—",
        dueDate: inv.dueDate.toISOString().slice(0, 10),
        balanceAmount: fromPaise(balPaise),
        status: inv.status,
        reminderSentD7: inv.reminderSentD7,
        reminderSentD15: inv.reminderSentD15,
        reminderSentD30: inv.reminderSentD30,
      });
    }
    return rows;
  });
}

export async function getRteReimbursementClaims(schoolId: string) {
  return withTenant(schoolId, async (tx) => {
    const [claims, studentRows] = await Promise.all([
      tx.query.rteReimbursementClaims.findMany({
        where: eq(rteReimbursementClaims.schoolId, schoolId),
        orderBy: [desc(rteReimbursementClaims.createdAt)],
      }),
      tx.query.students.findMany({
        where: eq(students.schoolId, schoolId),
        columns: {
          id: true,
          admissionNumber: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
        },
      }),
    ]);

    const stMap = new Map(studentRows.map((s) => [s.id, s]));
    return claims.map((c) => {
      const st = stMap.get(c.studentId);
      return {
        ...c,
        admissionNumber: st?.admissionNumber || "—",
        studentName: st
          ? `${safeDecrypt(st.firstNameEncrypted)} ${safeDecrypt(st.lastNameEncrypted)}`.trim() ||
            "Student"
          : "Student",
      };
    });
  });
}
