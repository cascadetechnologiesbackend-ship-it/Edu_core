import crypto from "crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { feeCarryForwards, feeInvoices } from "@schoolmitra/database/schema";

function toPaise(val: string | number | null | undefined): number {
  const num = typeof val === "string" ? parseFloat(val) : Number(val ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

function fromPaise(paise: number): string {
  return (paise / 100).toFixed(2);
}

/**
 * Returns a lookup map (`studentId -> Set<fromAcademicYearId>`) of prior academic years
 * whose unpaid fee balances have already been transferred into a newer-year `CF-...`
 * opening invoice via `fee_carry_forwards` (`APPLIED` or `SETTLED`).
 *
 * Used across Student Fee Card, Counter Collection, Due Fees, Defaulters, and Sub-Ledgers
 * to keep locked prior-year invoice history intact without double-counting student dues.
 */
export async function getCarriedFromYearIdsByStudent(
  schoolId: string,
  txOrDb: any,
  studentIds?: string[],
): Promise<Map<string, Set<string>>> {
  const result = new Map<string, Set<string>>();

  if (
    !txOrDb?.query?.feeCarryForwards?.findMany ||
    !txOrDb?.query?.feeInvoices?.findMany
  ) {
    return result;
  }

  const cfConditions: any[] = [
    eq(feeCarryForwards.schoolId, schoolId),
    inArray(feeCarryForwards.status, ["APPLIED", "SETTLED"]),
  ];
  if (studentIds && studentIds.length > 0) {
    cfConditions.push(inArray(feeCarryForwards.studentId, studentIds));
  }

  const cfRows = await txOrDb.query.feeCarryForwards.findMany({
    where: and(...cfConditions),
    columns: {
      studentId: true,
      fromAcademicYearId: true,
      toAcademicYearId: true,
    },
  });

  if (!Array.isArray(cfRows) || cfRows.length === 0) {
    return result;
  }

  const targetStudentIds = Array.from(
    new Set(cfRows.map((r: any) => r.studentId).filter(Boolean)),
  ) as string[];
  const targetToYearIds = Array.from(
    new Set(cfRows.map((r: any) => r.toAcademicYearId).filter(Boolean)),
  ) as string[];

  if (targetStudentIds.length === 0 || targetToYearIds.length === 0) {
    return result;
  }

  const targetInvoices = await txOrDb.query.feeInvoices.findMany({
    where: and(
      eq(feeInvoices.schoolId, schoolId),
      inArray(feeInvoices.studentId, targetStudentIds),
      inArray(feeInvoices.academicYearId, targetToYearIds),
      isNull(feeInvoices.deletedAt),
    ),
    columns: {
      studentId: true,
      academicYearId: true,
      invoiceNumber: true,
    },
  });

  const hasCfInvoiceSet = new Set<string>();
  for (const inv of targetInvoices) {
    if (
      typeof inv?.invoiceNumber === "string" &&
      inv.invoiceNumber.startsWith("CF-")
    ) {
      hasCfInvoiceSet.add(`${inv.studentId}:${inv.academicYearId}`);
    }
  }

  for (const cf of cfRows) {
    const key = `${cf.studentId}:${cf.toAcademicYearId}`;
    if (!hasCfInvoiceSet.has(key)) continue;
    let set = result.get(cf.studentId);
    if (!set) {
      set = new Set<string>();
      result.set(cf.studentId, set);
    }
    set.add(cf.fromAcademicYearId);
  }

  return result;
}

/**
 * Updates `fee_carry_forwards.status` between `APPLIED` and `SETTLED` whenever
 * payments, online settlements, cancellations, or refunds change a student's
 * carried-forward opening invoice balances.
 */
export async function syncCarryForwardStatusForStudents(
  schoolId: string,
  studentIds: string[],
  txOrDb: any,
): Promise<number> {
  const uniqueIds = Array.from(new Set(studentIds.filter(Boolean)));
  if (
    uniqueIds.length === 0 ||
    !txOrDb?.query?.feeCarryForwards?.findMany ||
    !txOrDb?.query?.feeInvoices?.findMany ||
    typeof txOrDb?.update !== "function"
  ) {
    return 0;
  }

  const cfRows = await txOrDb.query.feeCarryForwards.findMany({
    where: and(
      eq(feeCarryForwards.schoolId, schoolId),
      inArray(feeCarryForwards.studentId, uniqueIds),
      inArray(feeCarryForwards.status, ["APPLIED", "SETTLED"]),
    ),
  });

  if (!Array.isArray(cfRows) || cfRows.length === 0) {
    return 0;
  }

  const invRows = await txOrDb.query.feeInvoices.findMany({
    where: and(
      eq(feeInvoices.schoolId, schoolId),
      inArray(feeInvoices.studentId, uniqueIds),
      isNull(feeInvoices.deletedAt),
    ),
    columns: {
      studentId: true,
      academicYearId: true,
      invoiceNumber: true,
      balanceAmount: true,
      status: true,
    },
  });

  let updatedCount = 0;
  for (const cf of cfRows) {
    const cfInvoices = invRows.filter(
      (inv: any) =>
        inv.studentId === cf.studentId &&
        inv.academicYearId === cf.toAcademicYearId &&
        typeof inv.invoiceNumber === "string" &&
        inv.invoiceNumber.startsWith("CF-") &&
        inv.status !== "CANCELLED" &&
        inv.status !== "WAIVED",
    );

    const relevantInvoices =
      cfInvoices.length > 0
        ? cfInvoices
        : invRows.filter(
            (inv: any) =>
              inv.studentId === cf.studentId &&
              inv.academicYearId === cf.fromAcademicYearId &&
              inv.status !== "CANCELLED" &&
              inv.status !== "WAIVED",
          );

    if (relevantInvoices.length === 0) continue;

    const unpaidPaise = relevantInvoices.reduce(
      (sum: number, inv: any) => sum + Math.max(0, toPaise(inv.balanceAmount)),
      0,
    );

    const nextStatus = unpaidPaise <= 1 ? "SETTLED" : "APPLIED";
    if (cf.status !== nextStatus) {
      await txOrDb
        .update(feeCarryForwards)
        .set({ status: nextStatus })
        .where(
          and(
            eq(feeCarryForwards.id, cf.id),
            eq(feeCarryForwards.schoolId, schoolId),
          ),
        );
      updatedCount++;
    }
  }

  return updatedCount;
}

/**
 * Idempotently creates a `fee_carry_forwards` record and a matching `CF-...` opening
 * invoice in `toAcademicYearId` inside an active transaction.
 */
export async function createCarryForwardEntryAndInvoice(params: {
  schoolId: string;
  studentId: string;
  fromAcademicYearId: string;
  toAcademicYearId: string;
  duePaise: number;
  actorUserId: string | null;
  invoiceNumber?: string;
  dueDate?: Date;
  tx: any;
}): Promise<{
  created: boolean;
  carryRecord: any;
  openingInvoice: any | null;
}> {
  const {
    schoolId,
    studentId,
    fromAcademicYearId,
    toAcademicYearId,
    duePaise,
    actorUserId,
    tx,
  } = params;

  if (duePaise <= 0) {
    return { created: false, carryRecord: null, openingInvoice: null };
  }

  const existingCf = await tx.query.feeCarryForwards.findFirst({
    where: and(
      eq(feeCarryForwards.schoolId, schoolId),
      eq(feeCarryForwards.fromAcademicYearId, fromAcademicYearId),
      eq(feeCarryForwards.toAcademicYearId, toAcademicYearId),
      eq(feeCarryForwards.studentId, studentId),
    ),
  });

  if (existingCf) {
    return { created: false, carryRecord: existingCf, openingInvoice: null };
  }

  const dueAmountStr = fromPaise(duePaise);
  const [carryRecord] = await tx
    .insert(feeCarryForwards)
    .values({
      schoolId,
      fromAcademicYearId,
      toAcademicYearId,
      studentId,
      previousDueAmount: dueAmountStr,
      carriedAmount: dueAmountStr,
      status: "APPLIED",
      appliedById: actorUserId,
    })
    .returning();

  if (!carryRecord) {
    return { created: false, carryRecord: null, openingInvoice: null };
  }

  const randSuffix = crypto.randomBytes(2).toString("hex").toUpperCase();
  const invNumber =
    params.invoiceNumber || `CF-${Date.now().toString().slice(-6)}-${randSuffix}`;

  const [openingInvoice] = await tx
    .insert(feeInvoices)
    .values({
      schoolId,
      studentId,
      academicYearId: toAcademicYearId,
      invoiceNumber: invNumber,
      term: "ANNUAL",
      grossAmount: dueAmountStr,
      discountAmount: "0.00",
      lateFeeAmount: "0.00",
      taxAmount: "0.00",
      netAmount: dueAmountStr,
      paidAmount: "0.00",
      balanceAmount: dueAmountStr,
      dueDate: params.dueDate ?? new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      status: "PENDING",
    })
    .returning();

  return {
    created: true,
    carryRecord,
    openingInvoice: openingInvoice ?? null,
  };
}
