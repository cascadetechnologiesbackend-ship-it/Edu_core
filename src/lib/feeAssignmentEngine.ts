import { db, withTenant } from "@schoolmitra/database";
import {
  feeStructures,
  feeInvoices,
  feeConcessions,
  rteReimbursementClaims,
  students,
  academicYears,
  academicTerms,
  domainEvents,
  type ProrationMode,
} from "@schoolmitra/database/schema";
import { eq, and, asc, isNull, sql, inArray } from "drizzle-orm";
import crypto from "crypto";
import {
  postFeeInvoiceAccrualVoucher,
  postRteClaimAccrualVoucher,
} from "./erpAccountingPostingService";

export interface FeeProrationContext {
  joiningDate: string | Date;
}

export interface FeeProrationMetadata {
  mode: ProrationMode;
  joiningDate: string;
  academicYearStart: string;
  academicYearEnd: string;
  totalMonths: number | null;
  remainingMonths: number | null;
  matchedTermId: string | null;
  matchedTermName: string | null;
  termStartDate: string | null;
  termEndDate: string | null;
  originalGrossAmount: string;
  proratedGrossAmount: string;
  basis:
  | "MONTHLY_REMAINING_INCLUSIVE"
  | "ACADEMIC_TERM_END_DATE"
  | "STRUCTURE_DUE_DATE_FALLBACK"
  | "FULL_YEAR_NO_PRORATION"
  | "NONE";
}

export interface FeeProrationLinePreview {
  feeStructureId: string;
  feeHeadId: string;
  feeHeadName: string;
  feeHeadType: string;
  term: string;
  dueDate: string;
  prorationMode: ProrationMode;
  included: boolean;
  excludedReason?: string | undefined;
  originalAmount: string;
  proratedAmount: string;
  discountAmount: string;
  taxAmount: string;
  netAmount: string;
  prorationMeta: FeeProrationMetadata;
}

export interface MidYearFeeProrationPreviewResult {
  joiningDate: string;
  academicYearId: string;
  academicYearLabel: string;
  yearStartDate: string;
  yearEndDate: string;
  totalOriginalAmount: string;
  totalProratedNetAmount: string;
  lines: FeeProrationLinePreview[];
}

export function normalizeIsoDate(val: string | Date | null | undefined): string {
  if (!val) return new Date().toISOString().slice(0, 10);
  if (val instanceof Date) {
    return Number.isNaN(val.getTime())
      ? new Date().toISOString().slice(0, 10)
      : val.toISOString().slice(0, 10);
  }
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString().slice(0, 10)
    : parsed.toISOString().slice(0, 10);
}

/**
 * Converts a decimal currency string/number to exact integer paise (BigInt).
 * Zero floating-point drift.
 */
export function toPaise(amount: string | number | null | undefined): bigint {
  if (amount === null || amount === undefined) return 0n;
  const raw = String(amount).trim();
  if (!raw) return 0n;
  const neg = raw.startsWith("-");
  const clean = neg ? raw.slice(1) : raw;
  const match = clean.match(/^(\d+)(?:\.(\d+))?$/);
  if (!match) return 0n;
  const whole = BigInt(match[1] || "0");
  const fracRaw = (match[2] || "").padEnd(3, "0");
  const cents = BigInt(fracRaw.slice(0, 2));
  const roundingDigit = Number(fracRaw[2] || "0");
  let paise = whole * 100n + cents;
  if (roundingDigit >= 5) paise += 1n;
  return neg ? -paise : paise;
}

/**
 * Formats integer paise (BigInt) back to canonical 2-decimal currency string ("X.YY").
 */
export function fromPaise(paise: bigint): string {
  const neg = paise < 0n;
  const abs = neg ? -paise : paise;
  const whole = abs / 100n;
  const cents = String(abs % 100n).padStart(2, "0");
  return `${neg ? "-" : ""}${whole.toString()}.${cents}`;
}

/**
 * Exact half-up integer scaling: round((value * numerator) / denominator).
 */
export function mulDivHalfUp(
  value: bigint,
  numerator: bigint,
  denominator: bigint,
): bigint {
  if (denominator <= 0n) {
    throw new Error("Division denominator must be positive");
  }
  if (value === 0n || numerator === 0n) return 0n;
  return (value * numerator * 2n + denominator) / (2n * denominator);
}

/**
 * Parses YYYY-MM-DD strictly in calendar year/month space without timezone shifts.
 */
function parseYearMonth(iso: string): { year: number; month: number } {
  const parts = iso.split("-");
  const y = Number(parts[0] || 0);
  const m = Number(parts[1] || 1);
  return { year: y, month: m - 1 };
}

/**
 * Computes inclusive calendar months from startIso's month through endIso's month.
 * e.g. 2026-04-01 -> 2027-03-31 = 12 months.
 */
export function computeInclusiveMonths(startIso: string, endIso: string): number {
  const s = parseYearMonth(startIso);
  const e = parseYearMonth(endIso);
  return (e.year - s.year) * 12 + (e.month - s.month) + 1;
}

export interface TermBoundary {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  sortOrder?: number | null;
}

/**
 * Computes exact integer-paise proration for a single fee structure line item.
 */
export function computeProratedStructureAmount(params: {
  originalAmount: string | number;
  prorationMode: ProrationMode;
  structureDueDate: Date | string;
  joiningDateIso: string;
  yearStartIso: string;
  yearEndIso: string;
  terms: TermBoundary[];
}): {
  included: boolean;
  excludedReason?: string | undefined;
  proratedPaise: bigint;
  metadata: FeeProrationMetadata;
} {
  const originalPaise = toPaise(params.originalAmount);
  const dueIso = normalizeIsoDate(params.structureDueDate);
  const mode = params.prorationMode || "NONE";

  if (mode === "MONTHLY") {
    const totalMonths = Math.max(
      1,
      computeInclusiveMonths(params.yearStartIso, params.yearEndIso),
    );
    const effectiveStartIso =
      params.joiningDateIso <= params.yearStartIso
        ? params.yearStartIso
        : params.joiningDateIso;
    const rawRemaining = computeInclusiveMonths(
      effectiveStartIso,
      params.yearEndIso,
    );
    const remainingMonths = Math.max(1, Math.min(totalMonths, rawRemaining));
    const proratedPaise = mulDivHalfUp(
      originalPaise,
      BigInt(remainingMonths),
      BigInt(totalMonths),
    );

    return {
      included: true,
      proratedPaise,
      metadata: {
        mode,
        joiningDate: params.joiningDateIso,
        academicYearStart: params.yearStartIso,
        academicYearEnd: params.yearEndIso,
        totalMonths,
        remainingMonths,
        matchedTermId: null,
        matchedTermName: null,
        termStartDate: null,
        termEndDate: null,
        originalGrossAmount: fromPaise(originalPaise),
        proratedGrossAmount: fromPaise(proratedPaise),
        basis: "MONTHLY_REMAINING_INCLUSIVE",
      },
    };
  }

  if (mode === "TERMWISE") {
    const sortedTerms = [...params.terms].sort((a, b) =>
      a.startDate.localeCompare(b.startDate),
    );
    // Match enclosing academic term for structure.dueDate; if dueDate sits before term start,
    // pick the earliest term whose window has not ended by dueDate.
    const matchedTerm =
      sortedTerms.find(
        (t) => t.startDate <= dueIso && dueIso <= t.endDate,
      ) ??
      sortedTerms.find((t) => t.endDate >= dueIso) ??
      null;

    const effectiveTermEndIso = matchedTerm ? matchedTerm.endDate : dueIso;
    const effectiveTermStartIso = matchedTerm ? matchedTerm.startDate : dueIso;
    // WP5 Locked Adjustment 1:
    // Include active and future terms where termEndIso >= joiningIso in full;
    // skip only fully elapsed terms where termEndIso < joiningIso.
    const included = effectiveTermEndIso >= params.joiningDateIso;

    return {
      included,
      excludedReason: included
        ? undefined
        : `Term ended on ${effectiveTermEndIso} before joining date ${params.joiningDateIso}`,
      proratedPaise: included ? originalPaise : 0n,
      metadata: {
        mode,
        joiningDate: params.joiningDateIso,
        academicYearStart: params.yearStartIso,
        academicYearEnd: params.yearEndIso,
        totalMonths: null,
        remainingMonths: null,
        matchedTermId: matchedTerm?.id ?? null,
        matchedTermName: matchedTerm?.name ?? null,
        termStartDate: effectiveTermStartIso,
        termEndDate: effectiveTermEndIso,
        originalGrossAmount: fromPaise(originalPaise),
        proratedGrossAmount: included ? fromPaise(originalPaise) : "0.00",
        basis: matchedTerm
          ? "ACADEMIC_TERM_END_DATE"
          : "STRUCTURE_DUE_DATE_FALLBACK",
      },
    };
  }

  // FULL_YEAR or NONE -> 100% charged without proration
  return {
    included: true,
    proratedPaise: originalPaise,
    metadata: {
      mode,
      joiningDate: params.joiningDateIso,
      academicYearStart: params.yearStartIso,
      academicYearEnd: params.yearEndIso,
      totalMonths: null,
      remainingMonths: null,
      matchedTermId: null,
      matchedTermName: null,
      termStartDate: null,
      termEndDate: null,
      originalGrossAmount: fromPaise(originalPaise),
      proratedGrossAmount: fromPaise(originalPaise),
      basis: mode === "FULL_YEAR" ? "FULL_YEAR_NO_PRORATION" : "NONE",
    },
  };
}

function computeInvoiceNumbersFromGrossPaise(params: {
  grossPaise: bigint;
  feeHeadId: string;
  discountEligible?: boolean;
  isTaxable?: boolean;
  gstPercentage?: string | null;
  concessions: Array<{
    appliesTo: string;
    discountPercentage?: string | null;
    discountAmount?: string | null;
  }>;
}): {
  discountPaise: bigint;
  taxPaise: bigint;
  netPaise: bigint;
} {
  let discountPaise = 0n;
  const applicableConcession = params.concessions.find(
    (c) => c.appliesTo === "ALL" || c.appliesTo === params.feeHeadId,
  );

  if (applicableConcession) {
    if (applicableConcession.discountPercentage) {
      // Percentage in basis points (1% = 100 bps => max 10000n)
      const pctBps = toPaise(applicableConcession.discountPercentage);
      discountPaise = mulDivHalfUp(params.grossPaise, pctBps, 10000n);
    } else if (applicableConcession.discountAmount) {
      discountPaise = toPaise(applicableConcession.discountAmount);
    }
  }

  if (discountPaise > params.grossPaise) {
    discountPaise = params.grossPaise;
  }

  const taxablePaise = params.grossPaise - discountPaise;
  let taxPaise = 0n;
  if (params.isTaxable && params.gstPercentage) {
    const gstBps = toPaise(params.gstPercentage);
    if (gstBps > 0n) {
      taxPaise = mulDivHalfUp(taxablePaise, gstBps, 10000n);
    }
  }

  const netPaise = taxablePaise + taxPaise;
  return { discountPaise, taxPaise, netPaise };
}

/**
 * Automatically assigns/generates fee invoices for a specific student based on
 * active class-wise fee structures, applicable concessions, and optional mid-year proration.
 * Backwards-compatible: when prorationContext is omitted, behavior is unchanged for regular admissions.
 */
export async function autoAssignFeeStructuresToStudent(
  studentId: string,
  tx?: any,
  schoolIdHint?: string,
  prorationContext?: FeeProrationContext,
  createdVoucherSink?: Array<{ voucherId: string; sourceId: string }>,
): Promise<number> {
  const executeLogic = async (currentTx: any) => {
    if (typeof currentTx.execute === "function") {
      if (schoolIdHint) {
        await currentTx.execute(
          sql`SELECT set_config('app.current_school_id', ${schoolIdHint}, true)`,
        );
      } else {
        await currentTx.execute(
          sql`SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)`,
        );
      }
    }

    const student = await currentTx.query.students.findFirst({
      where: eq(students.id, studentId),
    });

    if (!student || !student.currentClassId || !student.isActive) {
      return 0;
    }

    if (typeof currentTx.execute === "function") {
      await currentTx.execute(
        sql`SELECT set_config('app.current_school_id', ${student.schoolId}, true)`,
      );
    }

    // Find active academic year for student
    const activeYear =
      (await currentTx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.id, student.academicYearId),
          eq(academicYears.isActive, true),
        ),
      })) ||
      (await currentTx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, student.schoolId),
          eq(academicYears.isActive, true),
        ),
      }));

    if (!activeYear) return 0;

    // Query all active fee structures for student's current class
    const rawClassStructures = await currentTx.query.feeStructures.findMany({
      where: and(
        eq(feeStructures.schoolId, student.schoolId),
        eq(feeStructures.academicYearId, activeYear.id),
        eq(feeStructures.classId, student.currentClassId),
        eq(feeStructures.isActive, true),
      ),
      with: { feeHead: true },
    });

    const classStructures = rawClassStructures.filter(
      (fs: any) => !fs.streamId || fs.streamId === (student.streamId ?? null),
    );

    if (!classStructures || classStructures.length === 0) return 0;

    // Query student concessions
    const concessions = await currentTx.query.feeConcessions.findMany({
      where: and(
        eq(feeConcessions.academicYearId, activeYear.id),
        eq(feeConcessions.studentId, student.id),
      ),
    });

    // Load academic terms only when prorationContext is active
    let yearTerms: TermBoundary[] = [];
    const joiningDateIso = prorationContext
      ? normalizeIsoDate(prorationContext.joiningDate)
      : "";
    const yearStartIso = activeYear.startDate
      ? normalizeIsoDate(activeYear.startDate)
      : `${new Date().getUTCFullYear()}-04-01`;
    const yearEndIso = activeYear.endDate
      ? normalizeIsoDate(activeYear.endDate)
      : `${new Date().getUTCFullYear() + 1}-03-31`;

    if (
      prorationContext &&
      typeof currentTx.query?.academicTerms?.findMany === "function"
    ) {
      const termRows = await currentTx.query.academicTerms.findMany({
        where: and(
          eq(academicTerms.schoolId, student.schoolId),
          eq(academicTerms.academicYearId, activeYear.id),
          eq(academicTerms.isActive, true),
          isNull(academicTerms.deletedAt),
        ),
        orderBy: [asc(academicTerms.sortOrder), asc(academicTerms.startDate)],
      });
      yearTerms = (termRows || []).map((t: any) => ({
        id: t.id,
        name: t.name,
        startDate: normalizeIsoDate(t.startDate),
        endDate: normalizeIsoDate(t.endDate),
        sortOrder: t.sortOrder,
      }));
    }

    let generatedCount = 0;

    for (const structure of classStructures) {
      const originalPaise = toPaise(structure.amount || "0");
      if (originalPaise <= 0n) continue;

      const headType = (structure.feeHead as any)?.headType;
      const headCode = (structure.feeHead as any)?.code;
      const headName = ((structure.feeHead as any)?.name || "").toLowerCase();

      // 1. Transport Opt-In Check
      const isTransportHead =
        headType === "TRANSPORT" ||
        headCode === "TRN" ||
        headName.includes("transport");
      if (isTransportHead && !student.optInTransport) {
        continue;
      }

      // 2. Hostel Opt-In Check
      const isHostelHead =
        headType === "HOSTEL" ||
        headCode === "HST" ||
        headName.includes("hostel");
      if (isHostelHead && !student.optInHostel) {
        continue;
      }

      // Check if invoice already exists for this student + structure
      const existingInvoice = await currentTx.query.feeInvoices.findFirst({
        where: and(
          eq(feeInvoices.studentId, student.id),
          eq(feeInvoices.feeStructureId, structure.id),
        ),
      });

      if (existingInvoice) continue;

      let grossPaise = originalPaise;
      let prorationMetadata: FeeProrationMetadata | null = null;

      if (prorationContext) {
        const prorationMode: ProrationMode =
          ((structure.feeHead as any)?.prorationMode as ProrationMode) || "NONE";
        const prorated = computeProratedStructureAmount({
          originalAmount: structure.amount || "0",
          prorationMode,
          structureDueDate: structure.dueDate,
          joiningDateIso,
          yearStartIso,
          yearEndIso,
          terms: yearTerms,
        });
        if (!prorated.included || prorated.proratedPaise <= 0n) {
          continue;
        }
        grossPaise = prorated.proratedPaise;
        prorationMetadata = prorated.metadata;
      }

      const { discountPaise, taxPaise, netPaise } =
        computeInvoiceNumbersFromGrossPaise({
          grossPaise,
          feeHeadId: structure.feeHeadId,
          isTaxable: Boolean((structure.feeHead as any)?.isTaxable),
          gstPercentage: (structure.feeHead as any)?.gstPercentage ?? null,
          concessions,
        });

      const invoiceNumber = `INV-${new Date().getFullYear()}-${crypto
        .randomBytes(4)
        .toString("hex")
        .toUpperCase()}`;

      const invoiceInsert = currentTx.insert(feeInvoices).values({
        invoiceNumber,
        schoolId: student.schoolId,
        studentId: student.id,
        academicYearId: activeYear.id,
        feeStructureId: structure.id,
        grossAmount: fromPaise(grossPaise),
        discountAmount: fromPaise(discountPaise),
        taxAmount: fromPaise(taxPaise),
        netAmount: fromPaise(netPaise),
        balanceAmount: fromPaise(netPaise),
        paidAmount: "0.00",
        dueDate: structure.dueDate,
        status: "PENDING",
        term: structure.term,
        ...(prorationMetadata
          ? { concessionDetails: { proration: prorationMetadata } }
          : {}),
      });

      const insertedRows =
        typeof (invoiceInsert as any).returning === "function"
          ? await (invoiceInsert as any).returning({ id: feeInvoices.id })
          : (await invoiceInsert, []);
      const insertedInvId =
        Array.isArray(insertedRows) && insertedRows[0]?.id
          ? insertedRows[0].id
          : null;

      if (insertedInvId) {
        const feeVoucherRes = await postFeeInvoiceAccrualVoucher(
          student.schoolId,
          {
            invoiceId: insertedInvId,
            studentId: student.id,
            invoiceNumber,
            netAmount: fromPaise(netPaise),
            taxAmount: fromPaise(taxPaise),
            isRefundable: Boolean((structure.feeHead as any)?.isRefundable),
            academicYearId: activeYear.id,
          },
          null,
          currentTx,
        );
        if (createdVoucherSink && feeVoucherRes?.voucher?.id) {
          createdVoucherSink.push({
            voucherId: feeVoucherRes.voucher.id,
            sourceId: insertedInvId,
          });
        }
      }

      generatedCount++;
    }

    return generatedCount;
  };

  if (tx) {
    return await executeLogic(tx);
  } else {
    return await db.transaction(async (trx) => {
      return await executeLogic(trx);
    });
  }
}

/**
 * Pure read-only preview of mid-year prorated fee assignment for a candidate joining date & class.
 * Used by Step 3 of /admissions/mid-year/new before creating the application/student.
 */
export async function previewMidYearFeeProration(
  schoolId: string,
  input: {
    academicYearId?: string | undefined;
    classId: string;
    joiningDate: string | Date;
    optInTransport?: boolean | undefined;
    optInHostel?: boolean | undefined;
    isRteApplicant?: boolean | undefined;
    hasSiblingInSchool?: boolean | undefined;
    isStaffWard?: boolean | undefined;
  },
): Promise<MidYearFeeProrationPreviewResult | null> {
  return withTenant(schoolId, async (tx) => {
    const activeYear = input.academicYearId
      ? await tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.id, input.academicYearId),
          eq(academicYears.schoolId, schoolId),
        ),
      })
      : await tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, schoolId),
          eq(academicYears.isActive, true),
        ),
      });

    if (!activeYear) return null;

    const classStructures = await tx.query.feeStructures.findMany({
      where: and(
        eq(feeStructures.schoolId, schoolId),
        eq(feeStructures.academicYearId, activeYear.id),
        eq(feeStructures.classId, input.classId),
        eq(feeStructures.isActive, true),
      ),
      with: { feeHead: true },
      orderBy: [asc(feeStructures.dueDate)],
    });
    const termRows = await tx.query.academicTerms.findMany({
      where: and(
        eq(academicTerms.schoolId, schoolId),
        eq(academicTerms.academicYearId, activeYear.id),
        eq(academicTerms.isActive, true),
        isNull(academicTerms.deletedAt),
      ),
      orderBy: [asc(academicTerms.sortOrder), asc(academicTerms.startDate)],
    });

    const joiningDateIso = normalizeIsoDate(input.joiningDate);
    const yearStartIso = normalizeIsoDate(activeYear.startDate);
    const yearEndIso = normalizeIsoDate(activeYear.endDate);
    const yearTerms: TermBoundary[] = termRows.map((t) => ({
      id: t.id,
      name: t.name,
      startDate: normalizeIsoDate(t.startDate),
      endDate: normalizeIsoDate(t.endDate),
      sortOrder: t.sortOrder,
    }));

    const syntheticConcessions: Array<{
      appliesTo: string;
      discountPercentage: string;
    }> = [];
    if (input.isRteApplicant) {
      syntheticConcessions.push({ appliesTo: "ALL", discountPercentage: "100.00" });
    } else if (input.isStaffWard) {
      syntheticConcessions.push({ appliesTo: "ALL", discountPercentage: "50.00" });
    } else if (input.hasSiblingInSchool) {
      syntheticConcessions.push({ appliesTo: "ALL", discountPercentage: "10.00" });
    }

    const lines: FeeProrationLinePreview[] = [];
    let totalOriginalPaise = 0n;
    let totalProratedNetPaise = 0n;

    for (const structure of classStructures) {
      const originalPaise = toPaise(structure.amount || "0");
      if (originalPaise <= 0n) continue;

      const head = structure.feeHead as any;
      const headType = String(head?.headType || "MISCELLANEOUS");
      const headCode = String(head?.code || "");
      const headName = String(head?.name || "Fee Head");

      const isTransport =
        headType === "TRANSPORT" ||
        headCode === "TRN" ||
        headName.toLowerCase().includes("transport");
      if (isTransport && !input.optInTransport) continue;

      const isHostel =
        headType === "HOSTEL" ||
        headCode === "HST" ||
        headName.toLowerCase().includes("hostel");
      if (isHostel && !input.optInHostel) continue;

      const prorationMode: ProrationMode =
        (head?.prorationMode as ProrationMode) || "NONE";
      const prorated = computeProratedStructureAmount({
        originalAmount: structure.amount || "0",
        prorationMode,
        structureDueDate: structure.dueDate,
        joiningDateIso,
        yearStartIso,
        yearEndIso,
        terms: yearTerms,
      });

      totalOriginalPaise += originalPaise;

      if (!prorated.included) {
        lines.push({
          feeStructureId: structure.id,
          feeHeadId: structure.feeHeadId,
          feeHeadName: headName,
          feeHeadType: headType,
          term: structure.term,
          dueDate: normalizeIsoDate(structure.dueDate),
          prorationMode,
          included: false,
          excludedReason: prorated.excludedReason,
          originalAmount: fromPaise(originalPaise),
          proratedAmount: "0.00",
          discountAmount: "0.00",
          taxAmount: "0.00",
          netAmount: "0.00",
          prorationMeta: prorated.metadata,
        });
        continue;
      }

      const { discountPaise, taxPaise, netPaise } =
        computeInvoiceNumbersFromGrossPaise({
          grossPaise: prorated.proratedPaise,
          feeHeadId: structure.feeHeadId,
          isTaxable: Boolean(head?.isTaxable),
          gstPercentage: head?.gstPercentage ?? null,
          concessions: syntheticConcessions,
        });

      totalProratedNetPaise += netPaise;

      lines.push({
        feeStructureId: structure.id,
        feeHeadId: structure.feeHeadId,
        feeHeadName: headName,
        feeHeadType: headType,
        term: structure.term,
        dueDate: normalizeIsoDate(structure.dueDate),
        prorationMode,
        included: true,
        originalAmount: fromPaise(originalPaise),
        proratedAmount: fromPaise(prorated.proratedPaise),
        discountAmount: fromPaise(discountPaise),
        taxAmount: fromPaise(taxPaise),
        netAmount: fromPaise(netPaise),
        prorationMeta: prorated.metadata,
      });
    }

    return {
      joiningDate: joiningDateIso,
      academicYearId: activeYear.id,
      academicYearLabel: activeYear.label,
      yearStartDate: yearStartIso,
      yearEndDate: yearEndIso,
      totalOriginalAmount: fromPaise(totalOriginalPaise),
      totalProratedNetAmount: fromPaise(totalProratedNetPaise),
      lines,
    };
  });
}

/**
 * Automatically assigns/generates fee invoices for ALL active students in a specific class.
 */
export async function autoAssignFeeStructuresForClass(
  schoolId: string,
  academicYearId: string,
  classId: string,
  tx?: any,
): Promise<number> {
  const executeLogic = async (currentTx: any) => {
    await currentTx.execute(
      sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`,
    );

    const classStudents = await currentTx.query.students.findMany({
      where: and(
        eq(students.schoolId, schoolId),
        eq(students.currentClassId, classId),
        eq(students.isActive, true),
      ),
    });

    let totalGenerated = 0;
    for (const student of classStudents) {
      const count = await autoAssignFeeStructuresToStudent(
        student.id,
        currentTx,
        schoolId,
      );
      totalGenerated += count;
    }

    return totalGenerated;
  };

  if (tx) {
    return await executeLogic(tx);
  } else {
    return await withTenant(schoolId, async (trx) => {
      return await executeLogic(trx);
    });
  }
}

/**
 * Recalculates discounts, taxes, net amounts, and balances for pending fee invoices
 * of a student when concessions are granted, updated, or sibling discounts applied.
 * Preserves existing `concessionDetails.proration` on mid-year prorated invoices.
 */
export async function recalculateStudentInvoices(
  studentId: string,
  tx?: any,
  schoolIdHint?: string,
): Promise<number> {
  const executeLogic = async (currentTx: any) => {
    if (schoolIdHint) {
      await currentTx.execute(
        sql`SELECT set_config('app.current_school_id', ${schoolIdHint}, true)`,
      );
    } else {
      await currentTx.execute(
        sql`SELECT set_config('app.current_role', 'PLATFORM_ADMIN', true)`,
      );
    }

    const student = await currentTx.query.students.findFirst({
      where: eq(students.id, studentId),
    });

    if (!student || !student.isActive) return 0;

    await currentTx.execute(
      sql`SELECT set_config('app.current_school_id', ${student.schoolId}, true)`,
    );

    // Fetch all active & approved/auto-applied concessions for this student
    const concessions = await currentTx.query.feeConcessions.findMany({
      where: and(
        eq(feeConcessions.studentId, student.id),
        eq(feeConcessions.isActive, true),
        inArray(feeConcessions.approvalStatus, ["AUTO_APPLIED", "APPROVED"]),
      ),
    });

    // Fetch all pending / unpaid invoices
    const invoices = await currentTx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.studentId, student.id),
        eq(feeInvoices.schoolId, student.schoolId),
      ),
      with: {
        feeStructure: {
          with: { feeHead: true },
        },
      },
    });

    let updatedCount = 0;

    for (const inv of invoices) {
      const paidPaise = toPaise(inv.paidAmount || "0");
      if (paidPaise > 0n) continue; // preserve already partially paid invoices

      const grossPaise = toPaise(inv.grossAmount || "0");
      if (grossPaise <= 0n) continue;

      const structure = inv.feeStructure;
      const feeHeadId = structure?.feeHeadId || "";

      const { discountPaise, taxPaise, netPaise: baseNetPaise } =
        computeInvoiceNumbersFromGrossPaise({
          grossPaise,
          feeHeadId,
          isTaxable: Boolean((structure?.feeHead as any)?.isTaxable),
          gstPercentage: (structure?.feeHead as any)?.gstPercentage ?? null,
          concessions,
        });

      const lateFeePaise = toPaise(inv.lateFeeAmount || "0");
      const netPaise = baseNetPaise + lateFeePaise;
      const balancePaise = netPaise - paidPaise;

      const existingDetails =
        inv.concessionDetails && typeof inv.concessionDetails === "object"
          ? (inv.concessionDetails as Record<string, unknown>)
          : null;

      await currentTx
        .update(feeInvoices)
        .set({
          discountAmount: fromPaise(discountPaise),
          taxAmount: fromPaise(taxPaise),
          netAmount: fromPaise(netPaise),
          balanceAmount: fromPaise(balancePaise),
          ...(existingDetails
            ? {
              concessionDetails: {
                ...existingDetails,
                lastRecalculatedAt: new Date().toISOString(),
              },
            }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(feeInvoices.id, inv.id));

      updatedCount++;
    }

    return updatedCount;
  };

  if (tx) {
    return await executeLogic(tx);
  } else {
    return await db.transaction(async (trx) => {
      return await executeLogic(trx);
    });
  }
}

export class ExitFeesDueError extends Error {
  public readonly outstandingPaise: bigint;
  public readonly code = "EXIT_FEES_DUE";

  constructor(outstandingPaise: bigint) {
    super(
      `Student has outstanding fees of ₹${fromPaise(outstandingPaise)} and school tcDuesPolicy is HARD_BLOCK.`,
    );
    this.name = "ExitFeesDueError";
    this.outstandingPaise = outstandingPaise;
  }
}

export interface ApplyExitFeeCapResult {
  outstandingPaise: bigint;
  cappedPaise: bigint;
  invoicesWaived: number;
  feeCapApplied: boolean;
}

/**
 * Computes outstanding fee balance for an exiting student in exact BigInt paise.
 * - Under STATUTORY_NON_BLOCKING (RTE Act 2009 Sec 5 default): caps/waives unpaid invoices
 *   (`PENDING`, `PARTIAL`, `OVERDUE`) by setting `status = 'WAIVED'` and `balanceAmount = '0.00'`
 *   with `concessionDetails.exitCap` metadata, and emits `ExitFeeCapAppliedEvent` to `domain_events`.
 * - Under HARD_BLOCK: throws `ExitFeesDueError` if outstanding balance > 0n.
 * Boundary: Operates strictly on existing `fee_invoices` (no WP9 tables).
 */
export async function applyExitFeeCap(
  schoolId: string,
  studentId: string,
  exitRequestId: string,
  tcDuesPolicy: "STATUTORY_NON_BLOCKING" | "HARD_BLOCK",
  tx: any,
  leavingDate?: string | Date,
): Promise<ApplyExitFeeCapResult> {
  await tx.execute(
    sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`,
  );

  const unpaidInvoices = await tx.query.feeInvoices.findMany({
    where: and(
      eq(feeInvoices.schoolId, schoolId),
      eq(feeInvoices.studentId, studentId),
      inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
    ),
  });

  let outstandingPaise = 0n;
  for (const inv of unpaidInvoices) {
    const bal = toPaise(inv.balanceAmount || "0");
    if (bal > 0n) {
      outstandingPaise += bal;
    }
  }

  if (outstandingPaise === 0n) {
    return {
      outstandingPaise: 0n,
      cappedPaise: 0n,
      invoicesWaived: 0,
      feeCapApplied: false,
    };
  }

  if (tcDuesPolicy === "HARD_BLOCK") {
    throw new ExitFeesDueError(outstandingPaise);
  }

  const now = new Date();
  const exitCappedMonth = normalizeIsoDate(leavingDate ?? now).slice(0, 7);
  let invoicesWaived = 0;

  for (const inv of unpaidInvoices) {
    const bal = toPaise(inv.balanceAmount || "0");
    if (bal <= 0n) continue;

    const existingDetails =
      inv.concessionDetails && typeof inv.concessionDetails === "object"
        ? (inv.concessionDetails as Record<string, unknown>)
        : {};

    await tx
      .update(feeInvoices)
      .set({
        status: "WAIVED",
        balanceAmount: "0.00",
        exitCappedAt: now,
        exitCappedMonth,
        concessionDetails: {
          ...existingDetails,
          exitCap: {
            exitRequestId,
            cappedPaise: bal.toString(),
            exitCappedMonth,
            policy: "STATUTORY_NON_BLOCKING",
            policyNote: "RTE Act 2009 Sec 5 — fees cannot block TC issuance",
            appliedAt: now.toISOString(),
          },
        },
        updatedAt: now,
      })
      .where(and(eq(feeInvoices.id, inv.id), eq(feeInvoices.schoolId, schoolId)));

    invoicesWaived++;
  }

  await tx.insert(domainEvents).values({
    schoolId,
    aggregateId: studentId,
    eventType: "ExitFeeCapAppliedEvent",
    payload: {
      studentId,
      exitRequestId,
      invoicesWaived,
      cappedPaise: outstandingPaise.toString(),
    },
    status: "PENDING",
  });

  return {
    outstandingPaise,
    cappedPaise: outstandingPaise,
    invoicesWaived,
    feeCapApplied: invoicesWaived > 0,
  };
}

/**
 * Splits a BigInt paise balance into N equal installments, distributing
 * remainder paise (`balance % count`) 1 paisa each to the earliest installments
 * so `sum(items) === balancePaise` with zero rounding drift.
 */
export function splitInvoiceIntoInstallmentsPaise(
  balancePaise: bigint,
  count: number,
): bigint[] {
  if (count <= 0) throw new Error("Installment count must be positive");
  const n = BigInt(count);
  const base = balancePaise / n;
  const remainder = Number(balancePaise % n);
  const result: bigint[] = [];
  for (let i = 0; i < count; i++) {
    result.push(base + (i < remainder ? 1n : 0n));
  }
  return result;
}

/**
 * Automatically applies 100% RTE_STATUTORY exemption (`AUTO_APPLIED`) for an RTE student
 * (`udiseEnrolledUnder = 'RTE'` or `rteApplicant = true`) and idempotently upserts
 * a `rte_reimbursement_claims` row for state recovery tracking.
 */
export async function applyRteStatutoryExemption(
  schoolId: string,
  studentId: string,
  tx: any,
  stateReimbursementCapPaise: bigint = 0n,
): Promise<{
  applied: boolean;
  tuitionExemptedPaise: bigint;
  claimId?: string | null;
  voucherId?: string | null;
}> {
  await tx.execute(
    sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`,
  );

  const student = await tx.query.students.findFirst({
    where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
  });
  if (!student) {
    return { applied: false, tuitionExemptedPaise: 0n };
  }

  const isRte =
    student.udiseEnrolledUnder === "RTE" || Boolean(student.rteApplicant);
  if (!isRte) {
    return { applied: false, tuitionExemptedPaise: 0n };
  }

  const existingConcession = await tx.query.feeConcessions.findFirst({
    where: and(
      eq(feeConcessions.schoolId, schoolId),
      eq(feeConcessions.studentId, studentId),
      eq(feeConcessions.academicYearId, student.academicYearId),
      eq(feeConcessions.concessionCategory, "RTE_STATUTORY"),
      eq(feeConcessions.isActive, true),
    ),
  });

  const now = new Date();
  if (!existingConcession) {
    await tx.insert(feeConcessions).values({
      schoolId,
      studentId,
      academicYearId: student.academicYearId,
      concessionType: "RTE_FREE",
      concessionCategory: "RTE_STATUTORY",
      concessionName: "RTE 25% Statutory Exemption (Sec 12(1)(c))",
      appliesTo: "ALL",
      discountPercentage: "100.00",
      approvalStatus: "AUTO_APPLIED",
      approvedAt: now,
      isActive: true,
    });
  }

  await recalculateStudentInvoices(studentId, tx, schoolId);

  const studentInvoices = await tx.query.feeInvoices.findMany({
    where: and(
      eq(feeInvoices.schoolId, schoolId),
      eq(feeInvoices.studentId, studentId),
      eq(feeInvoices.academicYearId, student.academicYearId),
    ),
    columns: { discountAmount: true },
  });

  let tuitionExemptedPaise = 0n;
  for (const inv of studentInvoices) {
    tuitionExemptedPaise += toPaise(inv.discountAmount || "0");
  }

  const exemptedStr = fromPaise(tuitionExemptedPaise);
  const capStr = fromPaise(stateReimbursementCapPaise);

  const claimUpsert = tx
    .insert(rteReimbursementClaims)
    .values({
      schoolId,
      academicYearId: student.academicYearId,
      studentId,
      tuitionExemptedAmount: exemptedStr,
      stateReimbursementCap: capStr,
      claimStatus: "ACCRUED",
    })
    .onConflictDoUpdate({
      target: [
        rteReimbursementClaims.schoolId,
        rteReimbursementClaims.academicYearId,
        rteReimbursementClaims.studentId,
      ],
      set: {
        tuitionExemptedAmount: exemptedStr,
        ...(stateReimbursementCapPaise > 0n
          ? { stateReimbursementCap: capStr }
          : {}),
        updatedAt: now,
      },
    });

  const claimRows =
    typeof (claimUpsert as any).returning === "function"
      ? await (claimUpsert as any).returning({ id: rteReimbursementClaims.id })
      : (await claimUpsert, []);
  const claimId =
    Array.isArray(claimRows) && claimRows[0]?.id ? claimRows[0].id : null;
  let voucherId: string | null = null;
  if (claimId && tuitionExemptedPaise > 0n) {
    const rteVoucherRes = await postRteClaimAccrualVoucher(
      schoolId,
      {
        claimId,
        studentId,
        amount: exemptedStr,
        academicYearId: student.academicYearId,
      },
      null,
      tx,
    );
    voucherId = rteVoucherRes?.voucher?.id ?? null;
  }

  return { applied: true, tuitionExemptedPaise, claimId, voucherId };
}
