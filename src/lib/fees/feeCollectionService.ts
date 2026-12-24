import crypto from "node:crypto";
import { and, asc, desc, eq, gt, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { withTenant } from "@schoolmitra/database";
import {
  academicYears,
  bankAccounts,
  classes,
  domainEvents,
  feeChallans,
  feeDueSlips,
  feeInvoices,
  feePayments,
  feeRefunds,
  schools,
  sections,
  studentFamilyMembers,
  students,
} from "@schoolmitra/database/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { logFeeAuditEvent } from "@/lib/auditLogger";
import {
  computeLegacySearchHash,
  computeSearchHash,
  decryptData,
} from "@/lib/encryption";
import { allocatePaymentToInstallmentsOldestFirst } from "@/lib/feeHardeningService";
import { postSystemVoucher } from "@/lib/voucherPostingService";
import {
  assertAcademicYearNotLocked,
  getBankAccountChartAccountId,
  getCashMainChartAccountId,
  getCautionDepositChartAccountId,
  getFeeRevenueClearingChartAccountId,
  getStudentReceivableChartAccountId,
} from "@/lib/chartOfAccountsEngine";
import {
  getCarriedFromYearIdsByStudent,
  syncCarryForwardStatusForStudents,
} from "@/lib/feeCarryForwardService";
import { fetchStudentFeeCard, projectToStudentFeeCard } from "@/lib/studentFeeCard";
import { archiveReceiptPdfToS3 } from "@/workers/financeAutomation";
import { invalidateFinanceOnPayment } from "@/lib/financeCache";
import { recordChequeInstrument } from "@/lib/chequeAndPettyCashService";
import { processSchoolFeeReminders } from "@/workers/feeReminderWorker";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toPaise(val: string | number | null | undefined): number {
  if (val === null || val === undefined) return 0;
  const num = typeof val === "number" ? val : parseFloat(String(val));
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

function fromPaise(paise: number): number {
  return Math.round(paise) / 100;
}

function formatSchoolAddress(school: any): string | undefined {
  if (!school) return undefined;
  const parts = [school.address, school.city, school.state, school.pincode]
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : undefined;
}

export interface InvoiceCollectionItem {
  invoiceId: string;
  amountPaid: number;
  discountAdjustment?: number | undefined;
  lateFeeAdjustment?: number | undefined;
}

export interface MultiInvoiceCollectionPayload {
  studentId: string;
  items: InvoiceCollectionItem[];
  paymentMethod: "CASH" | "UPI" | "CHEQUE" | "DD" | "NEFT" | "RTGS" | "ONLINE";
  bankAccountId?: string | null | undefined;
  transactionReference?: string | null | undefined;
  remarks?: string | null | undefined;
  idempotencyKey?: string | undefined;
  chequeDate?: string | null | undefined;
  drawnOnBank?: string | null | undefined;
  isPostDated?: boolean | undefined;
}

export interface StudentFinancialSummary {
  totalBilled: number;
  totalPaid: number;
  totalConcessions: number;
  totalRefunded: number;
  totalOutstanding: number;
  overdueAmount: number;
  creditBalance: number;
  recentPayments: Array<{
    id: string;
    receiptNumber: string;
    receiptGroupId: string | null;
    amountPaid: number;
    paymentMethod: string;
    paymentDate: string;
    transactionReference: string | null;
  }>;
}

interface CachedLookup {
  expiresAt: number;
  map: Map<string, string>;
}
const classCache = new Map<string, CachedLookup>();
const sectionCache = new Map<string, CachedLookup>();
const CLASS_CACHE_TTL_MS = 5 * 60 * 1000;

async function getCachedClassMap(schoolId: string): Promise<Map<string, string>> {
  const now = Date.now();
  const cached = classCache.get(schoolId);
  if (cached && cached.expiresAt > now) {
    return cached.map;
  }
  const schoolClasses = await withTenant(schoolId, async (tx) =>
    tx.query.classes.findMany({
      where: eq(classes.schoolId, schoolId),
      columns: { id: true, displayName: true },
    }),
  );
  const map = new Map(schoolClasses.map((c: any) => [c.id, c.displayName]));
  classCache.set(schoolId, { expiresAt: now + CLASS_CACHE_TTL_MS, map });
  return map;
}

async function getCachedSectionMap(schoolId: string): Promise<Map<string, string>> {
  const now = Date.now();
  const cached = sectionCache.get(schoolId);
  if (cached && cached.expiresAt > now) {
    return cached.map;
  }
  const schoolSections = await withTenant(schoolId, async (tx) => {
    if (!tx.query.sections?.findMany) return [];
    return await tx.query.sections.findMany({
      where: eq(sections.schoolId, schoolId),
      columns: { id: true, name: true },
    });
  });
  const map = new Map(schoolSections.map((s: any) => [s.id, s.name]));
  sectionCache.set(schoolId, { expiresAt: now + CLASS_CACHE_TTL_MS, map });
  return map;
}

async function resolveStudentDisplayInfo(tx: any, schoolId: string, studentId: string) {
  const student = await tx.query.students.findFirst({
    where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
  });
  const firstName = decryptData(student?.firstNameEncrypted || null) || "";
  const lastName = decryptData(student?.lastNameEncrypted || null) || "";
  const studentName = `${firstName} ${lastName}`.trim() || "Student";

  const [classRow, sectionRow] = await Promise.all([
    student?.currentClassId
      ? tx.query.classes.findFirst({
          where: and(eq(classes.id, student.currentClassId), eq(classes.schoolId, schoolId)),
        })
      : Promise.resolve(null),
    student?.currentSectionId
      ? tx.query.sections.findFirst({
          where: and(eq(sections.id, student.currentSectionId), eq(sections.schoolId, schoolId)),
        })
      : Promise.resolve(null),
  ]);

  const className = [classRow?.displayName || "Class", sectionRow?.name]
    .filter(Boolean)
    .join(" - ");

  return {
    studentName,
    admissionNumber: student?.admissionNumber || "N/A",
    className,
  };
}

export async function getCollectFeesPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [activeSchool, schoolBanks] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
      }),
      tx.query.bankAccounts.findMany({
        where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
      }),
    ]);

    if (!activeSchool) return null;

    const schoolAddress = [
      activeSchool.address,
      activeSchool.city,
      activeSchool.state,
      activeSchool.pincode,
    ]
      .filter(Boolean)
      .join(", ");

    return {
      userRole: ctx.role,
      schoolName: activeSchool.name,
      schoolAddress,
      schoolPhone: activeSchool.phone || undefined,
      mappedBanks: schoolBanks.map((b) => ({
        id: b.id,
        accountName: b.accountName,
        bankName: b.bankName,
        accountNumber: b.accountNumber,
      })),
    };
  });
}

export async function searchStudentsForFeesForActor(
  query?: string,
  options?: { offset?: number | undefined; limit?: number | undefined },
) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const cleanQuery = (query || "").trim();
  const pageLimit = Math.min(Math.max(options?.limit ?? 20, 1), 50);
  const pageOffset = Math.max(options?.offset ?? 0, 0);

  const [classMap, sectionMap] = await Promise.all([
    getCachedClassMap(school.id),
    getCachedSectionMap(school.id),
  ]);

  const result = await withTenant(school.id, async (tx) => {
    let studentRows: Array<{
      id: string;
      admissionNumber: string;
      firstNameEncrypted: string;
      lastNameEncrypted: string;
      currentClassId: string | null;
      currentSectionId?: string | null;
    }> = [];

    const hasSelect = typeof (tx as any).select === "function";

    if (!cleanQuery) {
      let prioritizedIds: string[] = [];
      if (hasSelect) {
        const dueRows = await (tx as any)
          .select({
            studentId: feeInvoices.studentId,
            dueSum: sql<string>`SUM(${feeInvoices.balanceAmount})`,
          })
          .from(feeInvoices)
          .where(
            and(
              eq(feeInvoices.schoolId, school.id),
              inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
              isNull(feeInvoices.deletedAt),
            ),
          )
          .groupBy(feeInvoices.studentId)
          .orderBy(sql`SUM(${feeInvoices.balanceAmount}) DESC`)
          .limit(pageLimit)
          .offset(pageOffset);
        prioritizedIds = dueRows.map((r: any) => r.studentId).filter(Boolean);
      }

      if (prioritizedIds.length > 0) {
        const dueStudents = await tx.query.students.findMany({
          where: and(
            eq(students.schoolId, school.id),
            eq(students.isActive, true),
            inArray(students.id, prioritizedIds),
          ),
          columns: {
            id: true,
            admissionNumber: true,
            firstNameEncrypted: true,
            lastNameEncrypted: true,
            currentClassId: true,
            currentSectionId: true,
          },
          limit: pageLimit,
        });
        studentRows = dueStudents;

        if (studentRows.length < pageLimit) {
          const remaining = pageLimit - studentRows.length;
          const excludeIds = studentRows.map((s) => s.id);
          const extraStudents = await tx.query.students.findMany({
            where: and(
              eq(students.schoolId, school.id),
              eq(students.isActive, true),
              ...(excludeIds.length > 0
                ? [
                    sql`${students.id} NOT IN (${sql.join(
                      excludeIds.map((id) => sql`${id}`),
                      sql`, `,
                    )})`,
                  ]
                : []),
            ),
            columns: {
              id: true,
              admissionNumber: true,
              firstNameEncrypted: true,
              lastNameEncrypted: true,
              currentClassId: true,
              currentSectionId: true,
            },
            limit: remaining,
          });
          studentRows = [...studentRows, ...extraStudents];
        }
      } else {
        studentRows = await tx.query.students.findMany({
          where: and(eq(students.schoolId, school.id), eq(students.isActive, true)),
          columns: {
            id: true,
            admissionNumber: true,
            firstNameEncrypted: true,
            lastNameEncrypted: true,
            currentClassId: true,
            currentSectionId: true,
          },
          limit: pageLimit,
          ...(pageOffset > 0 ? { offset: pageOffset } : {}),
        });
      }
    } else {
      const normQuery = cleanQuery.toLowerCase().replace(/\s+/g, " ").trim();
      const hash = computeSearchHash(normQuery);
      const legacyHash = computeLegacySearchHash(normQuery);
      const escapedLikeQuery = cleanQuery.replace(/[%_\\]/g, "\\$&");

      const searchConditions: any[] = [
        ilike(students.admissionNumber, `${escapedLikeQuery}%`),
        ilike(students.rollNumber, `${escapedLikeQuery}%`),
        eq(students.firstNameSearchHash, hash),
        eq(students.lastNameSearchHash, hash),
        eq(students.firstNameSearchHash, legacyHash),
        eq(students.lastNameSearchHash, legacyHash),
      ];

      if (UUID_REGEX.test(cleanQuery)) {
        searchConditions.push(eq(students.id, cleanQuery));
      }

      const prefixTokenHashes: string[] = [];
      if (normQuery.length >= 3) {
        prefixTokenHashes.push(hash, legacyHash);
      }

      const parts = normQuery.split(/\s+/).filter(Boolean);
      if (parts.length > 1) {
        for (const part of parts) {
          const pHash = computeSearchHash(part);
          const pLegacy = computeLegacySearchHash(part);
          searchConditions.push(
            eq(students.firstNameSearchHash, pHash),
            eq(students.lastNameSearchHash, pHash),
            eq(students.firstNameSearchHash, pLegacy),
            eq(students.lastNameSearchHash, pLegacy),
          );
          if (part.length >= 3) {
            prefixTokenHashes.push(pHash, pLegacy);
          }
        }
      }

      if (prefixTokenHashes.length > 0) {
        const uniquePrefixHashes = Array.from(new Set(prefixTokenHashes));
        searchConditions.push(
          sql`${students.namePrefixHashes} && ARRAY[${sql.join(
            uniquePrefixHashes.map((h) => sql`${h}`),
            sql`, `,
          )}]::text[]`,
        );
      }

      const matchingClassIds: string[] = [];
      for (const [cid, cname] of classMap.entries()) {
        if (cname && cname.toLowerCase().includes(normQuery)) {
          matchingClassIds.push(cid);
        }
      }
      if (matchingClassIds.length > 0) {
        searchConditions.push(inArray(students.currentClassId, matchingClassIds));
      }

      const matchingSectionIds: string[] = [];
      for (const [sid, sname] of sectionMap.entries()) {
        if (sname && sname.toLowerCase().includes(normQuery)) {
          matchingSectionIds.push(sid);
        }
      }
      if (matchingSectionIds.length > 0) {
        searchConditions.push(inArray(students.currentSectionId, matchingSectionIds));
      }

      if (hasSelect) {
        const [famRows, invRows, payRows] = await Promise.all([
          (tx as any)
            .select({ studentId: studentFamilyMembers.studentId })
            .from(studentFamilyMembers)
            .where(
              and(
                eq(studentFamilyMembers.schoolId, school.id),
                or(
                  eq(studentFamilyMembers.mobileSearchHash, hash),
                  eq(studentFamilyMembers.mobileSearchHash, legacyHash),
                  eq(studentFamilyMembers.emailSearchHash, hash),
                  eq(studentFamilyMembers.emailSearchHash, legacyHash),
                ),
              ),
            )
            .limit(20),
          (tx as any)
            .select({ studentId: feeInvoices.studentId })
            .from(feeInvoices)
            .where(
              and(
                eq(feeInvoices.schoolId, school.id),
                ilike(feeInvoices.invoiceNumber, `${escapedLikeQuery}%`),
              ),
            )
            .limit(20),
          (tx as any)
            .select({ studentId: feePayments.studentId })
            .from(feePayments)
            .where(
              and(
                eq(feePayments.schoolId, school.id),
                or(
                  ilike(feePayments.receiptNumber, `${escapedLikeQuery}%`),
                  ilike(feePayments.receiptGroupId, `${escapedLikeQuery}%`),
                ),
              ),
            )
            .limit(20),
        ]);

        const auxStudentIds = Array.from(
          new Set(
            [
              ...famRows.map((r: any) => r.studentId),
              ...invRows.map((r: any) => r.studentId),
              ...payRows.map((r: any) => r.studentId),
            ].filter(Boolean),
          ),
        );
        if (auxStudentIds.length > 0) {
          searchConditions.push(inArray(students.id, auxStudentIds));
        }
      }

      studentRows = await tx.query.students.findMany({
        where: and(
          eq(students.schoolId, school.id),
          eq(students.isActive, true),
          or(...searchConditions),
        ),
        columns: {
          id: true,
          admissionNumber: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
          currentClassId: true,
          currentSectionId: true,
        },
        limit: pageLimit,
        ...(pageOffset > 0 ? { offset: pageOffset } : {}),
      });
    }

    if (studentRows.length === 0) return [];

    const matchedStudents = studentRows.map((s) => {
      const firstName = decryptData(s.firstNameEncrypted) || "";
      const lastName = decryptData(s.lastNameEncrypted) || "";
      const fullName = `${firstName} ${lastName}`.trim();
      const className = s.currentClassId
        ? classMap.get(s.currentClassId) || "Class"
        : "Unassigned";
      const sectionName = s.currentSectionId
        ? sectionMap.get(s.currentSectionId) || null
        : null;

      return {
        id: s.id,
        admissionNumber: s.admissionNumber || "",
        name: fullName || "Student",
        className,
        sectionName,
      };
    });

    const matchedIds = matchedStudents.map((s) => s.id);
    const [studentInvoices, carriedFromMap] = await Promise.all([
      tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, school.id),
          inArray(feeInvoices.studentId, matchedIds),
          inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
          isNull(feeInvoices.deletedAt),
        ),
      }),
      getCarriedFromYearIdsByStudent(school.id, tx, matchedIds),
    ]);

    const duesMap = new Map<string, { totalDuePaise: number; count: number }>();
    for (const inv of studentInvoices) {
      if (
        inv.academicYearId &&
        carriedFromMap.get(inv.studentId)?.has(inv.academicYearId)
      ) {
        continue;
      }
      const existing = duesMap.get(inv.studentId) || { totalDuePaise: 0, count: 0 };
      existing.totalDuePaise += toPaise(inv.balanceAmount);
      existing.count += 1;
      duesMap.set(inv.studentId, existing);
    }

    const projected = matchedStudents.map((s) => {
      const dueInfo = duesMap.get(s.id) || { totalDuePaise: 0, count: 0 };
      return projectToStudentFeeCard({
        id: s.id,
        admissionNumber: s.admissionNumber,
        fullName: s.name,
        name: s.name,
        className: s.className,
        sectionName: s.sectionName,
        totalDue: fromPaise(dueInfo.totalDuePaise),
        pendingInvoiceCount: dueInfo.count,
      });
    });

    projected.sort((a, b) => (b.totalDue || 0) - (a.totalDue || 0));
    return projected;
  });

  return {
    success: true as const,
    students: result,
    hasMore: result.length === pageLimit,
  };
}

export async function getStudentFeeCardForActor(studentId: string) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  if (!studentId) {
    return {
      success: false as const,
      message: "Student ID is required",
      feeCard: null,
      summary: null,
    };
  }

  const feeCard = await withTenant(school.id, async (tx) =>
    fetchStudentFeeCard(tx, school.id, studentId),
  );
  if (!feeCard) {
    return {
      success: false as const,
      message: "Student not found",
      feeCard: null,
      summary: null,
    };
  }

  const summary = await withTenant(school.id, async (tx): Promise<StudentFinancialSummary> => {
    const [activePayments, allPayments] = await Promise.all([
      tx.query.feePayments.findMany({
        where: and(
          eq(feePayments.schoolId, school.id),
          eq(feePayments.studentId, studentId),
          eq(feePayments.isCancelled, false),
        ),
        orderBy: [desc(feePayments.paymentDate)],
        limit: 15,
      }),
      tx.query.feePayments.findMany({
        where: and(eq(feePayments.schoolId, school.id), eq(feePayments.studentId, studentId)),
        columns: { id: true, amountPaid: true, isCancelled: true },
      }),
    ]);

    const allPaymentIds = allPayments.map((p) => p.id);
    const refunds =
      allPaymentIds.length > 0
        ? await tx.query.feeRefunds.findMany({
            where: and(
              eq(feeRefunds.schoolId, school.id),
              inArray(feeRefunds.feePaymentId, allPaymentIds),
              inArray(feeRefunds.status, ["APPROVED", "PROCESSED"]),
            ),
          })
        : [];

    const now = Date.now();
    let totalBilledPaise = 0;
    let totalConcessionsPaise = 0;
    let totalOutstandingPaise = 0;
    let overduePaise = 0;

    for (const inv of feeCard.invoices) {
      if (inv.status === "CANCELLED" || inv.status === "WAIVED" || inv.status === "PROJECTED") {
        continue;
      }
      totalBilledPaise += toPaise(inv.netAmount);
      totalConcessionsPaise += toPaise(inv.discountAmount);
      const balP = toPaise(inv.balanceAmount);
      if (["PENDING", "PARTIAL", "OVERDUE"].includes(inv.status)) {
        totalOutstandingPaise += balP;
        const dueTs = inv.dueDate ? new Date(inv.dueDate).getTime() : NaN;
        if (inv.status === "OVERDUE" || (Number.isFinite(dueTs) && dueTs < now && balP > 0)) {
          overduePaise += balP;
        }
      }
    }

    let totalPaidPaise = 0;
    for (const p of allPayments) {
      if (!p.isCancelled) totalPaidPaise += toPaise(p.amountPaid);
    }

    let totalRefundedPaise = 0;
    for (const r of refunds) {
      totalRefundedPaise += toPaise(r.refundAmount);
    }

    return {
      totalBilled: fromPaise(totalBilledPaise),
      totalPaid: fromPaise(totalPaidPaise),
      totalConcessions: fromPaise(totalConcessionsPaise),
      totalRefunded: fromPaise(totalRefundedPaise),
      totalOutstanding: fromPaise(totalOutstandingPaise),
      overdueAmount: fromPaise(overduePaise),
      creditBalance: feeCard.creditBalance,
      recentPayments: activePayments.map((p) => ({
        id: p.id,
        receiptNumber: p.receiptNumber,
        receiptGroupId: p.receiptGroupId || null,
        amountPaid: fromPaise(toPaise(p.amountPaid)),
        paymentMethod: p.paymentMethod,
        paymentDate:
          p.paymentDate instanceof Date
            ? p.paymentDate.toISOString()
            : String(p.paymentDate),
        transactionReference: p.transactionReference || null,
      })),
    };
  });

  return { success: true as const, feeCard, summary };
}

export async function getStudentInvoicesForActor(studentId: string) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  if (!studentId) {
    return { success: false as const, message: "Student ID is required", invoices: [] };
  }

  const invoices = await withTenant(school.id, async (tx) => {
    const [invRows, carriedFromMap] = await Promise.all([
      tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, school.id),
          eq(feeInvoices.studentId, studentId),
          inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
          isNull(feeInvoices.deletedAt),
        ),
        with: { feeStructure: { with: { feeHead: true } } },
        orderBy: [desc(feeInvoices.dueDate)],
      }),
      getCarriedFromYearIdsByStudent(school.id, tx, [studentId]),
    ]);
    const carriedYears = carriedFromMap.get(studentId);
    return invRows.filter(
      (inv) => !(inv.academicYearId && carriedYears?.has(inv.academicYearId)),
    );
  });

  const now = new Date();
  const mapped = invoices.map((inv) => {
    let suggestedLateFeePaise = 0;
    if (inv.dueDate && new Date(inv.dueDate) < now) {
      const daysOverdue = Math.floor(
        (now.getTime() - new Date(inv.dueDate).getTime()) / (1000 * 60 * 60 * 24),
      );
      const graceDays = inv.feeStructure?.lateFeeStartAfterDays || 0;
      if (daysOverdue > graceDays) {
        const daysPastGrace = daysOverdue - graceDays;
        const fixedPaise = toPaise(inv.feeStructure?.lateFeeAmount);
        const dailyPaise = toPaise(inv.feeStructure?.dailyLateFeeAmount);
        const capPaise = inv.feeStructure?.lateFeeCap
          ? toPaise(inv.feeStructure.lateFeeCap)
          : Number.MAX_SAFE_INTEGER;

        let calculatedPaise = fixedPaise;
        if (dailyPaise > 0) {
          calculatedPaise += daysPastGrace * dailyPaise;
        }
        suggestedLateFeePaise = Math.min(calculatedPaise, capPaise);
      }
    }

    return {
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      feeHeadName:
        inv.feeStructure?.feeHead?.name ||
        (typeof inv.invoiceNumber === "string" && inv.invoiceNumber.startsWith("CF-")
          ? "Carried Forward Balance"
          : "Fee Invoice"),
      term: inv.term,
      dueDate: inv.dueDate ? new Date(inv.dueDate).toISOString() : new Date().toISOString(),
      grossAmount: fromPaise(toPaise(inv.grossAmount)),
      discountAmount: fromPaise(toPaise(inv.discountAmount)),
      lateFeeAmount: fromPaise(toPaise(inv.lateFeeAmount)),
      taxAmount: fromPaise(toPaise(inv.taxAmount)),
      netAmount: fromPaise(toPaise(inv.netAmount)),
      paidAmount: fromPaise(toPaise(inv.paidAmount)),
      balanceAmount: fromPaise(toPaise(inv.balanceAmount)),
      suggestedLateFee: fromPaise(suggestedLateFeePaise),
      status: inv.status,
    };
  });

  return { success: true as const, invoices: mapped };
}

export async function processCounterCollectionForActor(
  input: MultiInvoiceCollectionPayload,
) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const studentId = input.studentId;
  const items = input.items;
  const paymentMethod = input.paymentMethod || "CASH";
  const bankAccountId = input.bankAccountId || null;
  const transactionReference = input.transactionReference || null;
  const remarks = input.remarks || null;
  const idempotencyKey = input.idempotencyKey || null;
  const chequeDate = input.chequeDate || null;
  const drawnOnBank = input.drawnOnBank || null;
  const isPostDated = Boolean(input.isPostDated);

  if (!items || items.length === 0) {
    return {
      success: false as const,
      message: "At least one invoice must be selected for payment.",
    };
  }

  let totalAmountPaidPaise = 0;
  for (const item of items) {
    if (
      !item ||
      typeof item.amountPaid !== "number" ||
      !Number.isFinite(item.amountPaid) ||
      Math.round(item.amountPaid * 100) <= 0
    ) {
      return { success: false as const, message: "Payment amount must be greater than zero." };
    }
    totalAmountPaidPaise += Math.round(item.amountPaid * 100);
  }

  if (totalAmountPaidPaise <= 0) {
    return {
      success: false as const,
      message: "Total payment amount must be greater than zero.",
    };
  }

  const totalAmountPaid = fromPaise(totalAmountPaidPaise);
  const schoolAddress = formatSchoolAddress(school);
  const schoolPhone = school.phone || undefined;

  try {
    if (idempotencyKey) {
      const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const idempPayload = await withTenant(school.id, async (tx) => {
        const existingPayments = await tx.query.feePayments.findMany({
          where: and(
            eq(feePayments.schoolId, school.id),
            eq(feePayments.collectedById, ctx.userId),
            eq(feePayments.idempotencyKey, idempotencyKey),
            gt(feePayments.createdAt, yesterday),
          ),
          with: { invoice: { with: { feeStructure: { with: { feeHead: true } } } } },
        });

        if (existingPayments.length === 0 || !existingPayments[0]) return null;
        const firstPayment = existingPayments[0];
        const stuInfo = await resolveStudentDisplayInfo(tx, school.id, firstPayment.studentId);
        return { existingPayments, firstPayment, stuInfo };
      });

      if (idempPayload) {
        const { existingPayments, firstPayment, stuInfo } = idempPayload;
        const totalPaid = fromPaise(
          existingPayments.reduce((acc, p) => acc + toPaise(p.amountPaid), 0),
        );
        return {
          success: true as const,
          message: "Idempotent response: payment was already processed.",
          receiptNumber: firstPayment.receiptGroupId || firstPayment.receiptNumber,
          paymentId: firstPayment.id,
          totalAmountPaid: totalPaid,
          paymentMethod: firstPayment.paymentMethod,
          transactionReference: firstPayment.transactionReference || undefined,
          date: firstPayment.paymentDate
            ? new Date(firstPayment.paymentDate).toLocaleString("en-IN")
            : new Date().toLocaleString("en-IN"),
          receiptData: {
            schoolName: school.name || "SchoolMitra Campus",
            schoolAddress,
            schoolPhone,
            receiptNumber: firstPayment.receiptGroupId || firstPayment.receiptNumber,
            date: firstPayment.paymentDate
              ? new Date(firstPayment.paymentDate).toISOString()
              : new Date().toISOString(),
            cashierName: ctx.email,
            student: {
              name: stuInfo.studentName,
              admissionNumber: stuInfo.admissionNumber,
              className: stuInfo.className,
            },
            items: existingPayments.map((p) => ({
              feeHeadName: p.invoice?.feeStructure?.feeHead?.name || "Fee Invoice",
              invoiceNumber: p.invoice?.invoiceNumber || "N/A",
              term: p.invoice?.term || "ANNUAL",
              grossAmount: fromPaise(toPaise(p.invoice?.grossAmount ?? p.amountPaid)),
              discountAmount: fromPaise(toPaise(p.invoice?.discountAmount)),
              lateFeeAmount: fromPaise(toPaise(p.invoice?.lateFeeAmount)),
              amountPaid: fromPaise(toPaise(p.amountPaid)),
              balanceRemaining: fromPaise(toPaise(p.invoice?.balanceAmount)),
            })),
            totalAmountPaid: totalPaid,
            paymentMethod: firstPayment.paymentMethod,
            transactionReference: firstPayment.transactionReference,
            remarks: firstPayment.remarks,
            paymentId: firstPayment.id,
          },
        };
      }
    }

    const baseReceiptNumber = `REC-${new Date().getFullYear()}-${crypto
      .randomBytes(3)
      .toString("hex")
      .toUpperCase()}`;

    const receiptItems: Array<{
      feeHeadName: string;
      invoiceNumber: string;
      term: string;
      grossAmount: number;
      discountAmount?: number;
      lateFeeAmount?: number;
      amountPaid: number;
      balanceRemaining: number;
    }> = [];

    let primaryPaymentId = "";
    let resolvedStudentId = studentId;
    let studentDisplayInfo = {
      studentName: "Student",
      admissionNumber: "N/A",
      className: "Class",
    };

    await withTenant(school.id, async (tx) => {
      await assertAcademicYearNotLocked(school.id, new Date(), tx);

      let itemIndex = 0;
      const recordedInvoiceIds: string[] = [];
      let totalDiscountAdjPaise = 0;
      let totalLateFeeAdjPaise = 0;
      let cautionDepositCreditPaise = 0;

      for (const item of items) {
        const itemAmountPaidPaise = Math.round(item.amountPaid * 100);
        if (!item || itemAmountPaidPaise <= 0) continue;
        itemIndex++;

        const [lockedInvoice] = await tx
          .select()
          .from(feeInvoices)
          .where(and(eq(feeInvoices.id, item.invoiceId), eq(feeInvoices.schoolId, school.id)))
          .for("update");

        if (!lockedInvoice) {
          throw new Error(`Invoice #${item.invoiceId} not found.`);
        }

        if (!resolvedStudentId) {
          resolvedStudentId = lockedInvoice.studentId;
        }

        const invoiceWithRelations = await tx.query.feeInvoices.findFirst({
          where: eq(feeInvoices.id, lockedInvoice.id),
          with: { feeStructure: { with: { feeHead: true } } },
        });
        const invoice = invoiceWithRelations || (lockedInvoice as any);

        const currentGrossPaise = toPaise(lockedInvoice.grossAmount);
        const discountAdjPaise =
          item.discountAdjustment && item.discountAdjustment > 0
            ? Math.round(item.discountAdjustment * 100)
            : 0;
        const lateFeeAdjPaise =
          item.lateFeeAdjustment && item.lateFeeAdjustment > 0
            ? Math.round(item.lateFeeAdjustment * 100)
            : 0;
        totalDiscountAdjPaise += discountAdjPaise;
        totalLateFeeAdjPaise += lateFeeAdjPaise;
        if (invoice.feeStructure?.feeHead?.isRefundable === true) {
          cautionDepositCreditPaise += itemAmountPaidPaise;
        }

        const currentDiscountPaise = toPaise(lockedInvoice.discountAmount) + discountAdjPaise;
        const currentLateFeePaise = toPaise(lockedInvoice.lateFeeAmount) + lateFeeAdjPaise;
        const currentTaxPaise = toPaise(lockedInvoice.taxAmount);

        const newNetPaise = Math.max(
          0,
          currentGrossPaise - currentDiscountPaise + currentLateFeePaise + currentTaxPaise,
        );
        const currentPaidPaise = toPaise(invoice.paidAmount);
        const outstandingBalancePaise = Math.max(0, newNetPaise - currentPaidPaise);

        if (itemAmountPaidPaise > outstandingBalancePaise) {
          throw new Error(
            `Payment amount ₹${fromPaise(itemAmountPaidPaise)} exceeds outstanding invoice balance of ₹${fromPaise(
              outstandingBalancePaise,
            ).toFixed(2)}.`,
          );
        }

        const newPaidPaise = currentPaidPaise + itemAmountPaidPaise;
        const newBalancePaise = Math.max(0, newNetPaise - newPaidPaise);

        let newStatus: any = invoice.status;
        if (newBalancePaise <= 0) newStatus = "PAID";
        else if (newPaidPaise > 0) newStatus = "PARTIAL";

        const itemReceiptNumber =
          items.length === 1 ? baseReceiptNumber : `${baseReceiptNumber}-${itemIndex}`;

        const [payment] = await tx
          .insert(feePayments)
          .values({
            receiptNumber: itemReceiptNumber,
            receiptGroupId: baseReceiptNumber,
            idempotencyKey: idempotencyKey || null,
            schoolId: invoice.schoolId,
            studentId: invoice.studentId,
            feeInvoiceId: invoice.id,
            amountPaid: (itemAmountPaidPaise / 100).toFixed(2),
            paymentMethod,
            transactionReference,
            paymentDate: new Date(),
            remarks,
            collectedById: ctx.userId,
            status: "ACTIVE",
            isCancelled: false,
          })
          .returning();

        if (!payment) throw new Error("Failed to record fee payment.");
        if (!primaryPaymentId) primaryPaymentId = payment.id;
        recordedInvoiceIds.push(invoice.id);

        await tx
          .update(feeInvoices)
          .set({
            discountAmount: (currentDiscountPaise / 100).toFixed(2),
            lateFeeAmount: (currentLateFeePaise / 100).toFixed(2),
            netAmount: (newNetPaise / 100).toFixed(2),
            paidAmount: (newPaidPaise / 100).toFixed(2),
            balanceAmount: (newBalancePaise / 100).toFixed(2),
            status: newStatus,
            updatedAt: new Date(),
          })
          .where(and(eq(feeInvoices.id, invoice.id), eq(feeInvoices.schoolId, school.id)));

        await logFeeAuditEvent(tx, {
          schoolId: school.id,
          action: "FEE_COLLECTED",
          entityType: "FEE_PAYMENT",
          entityId: payment.id,
          previousData: {
            invoiceId: invoice.id,
            paidAmount: invoice.paidAmount,
            balanceAmount: invoice.balanceAmount,
          },
          newData: {
            paymentId: payment.id,
            receiptNumber: itemReceiptNumber,
            amountPaid: fromPaise(itemAmountPaidPaise),
            newPaidAmount: fromPaise(newPaidPaise),
            newBalanceAmount: fromPaise(newBalancePaise),
            paymentMethod,
          },
          reason:
            remarks ||
            `Counter collection of ₹${(itemAmountPaidPaise / 100).toFixed(2)} via ${paymentMethod}`,
          performedById: ctx.userId,
        });

        await allocatePaymentToInstallmentsOldestFirst(
          school.id,
          invoice.id,
          BigInt(itemAmountPaidPaise),
          tx,
        );

        receiptItems.push({
          feeHeadName:
            invoice.feeStructure?.feeHead?.name ||
            (typeof invoice.invoiceNumber === "string" &&
            invoice.invoiceNumber.startsWith("CF-")
              ? "Carried Forward Balance"
              : "Fee Invoice"),
          invoiceNumber: invoice.invoiceNumber,
          term: invoice.term,
          grossAmount: fromPaise(currentGrossPaise),
          discountAmount: fromPaise(currentDiscountPaise),
          lateFeeAmount: fromPaise(currentLateFeePaise),
          amountPaid: fromPaise(itemAmountPaidPaise),
          balanceRemaining: fromPaise(newBalancePaise),
        });
      }

      if (resolvedStudentId) {
        studentDisplayInfo = await resolveStudentDisplayInfo(tx, school.id, resolvedStudentId);
      }

      const debitAccountId =
        bankAccountId && bankAccountId !== "CASH"
          ? await getBankAccountChartAccountId(school.id, bankAccountId, tx)
          : await getCashMainChartAccountId(school.id, tx);
      const creditAccountId = await getStudentReceivableChartAccountId(school.id, tx);

      const formattedTotal = (totalAmountPaidPaise / 100).toFixed(2);
      const netReceivableAndCautionPaise = Math.max(
        0,
        totalAmountPaidPaise + totalDiscountAdjPaise - totalLateFeeAdjPaise,
      );
      const effectiveCautionCreditPaise = Math.min(
        cautionDepositCreditPaise,
        netReceivableAndCautionPaise,
      );
      const receivableCreditPaise = Math.max(
        0,
        netReceivableAndCautionPaise - effectiveCautionCreditPaise,
      );

      if (primaryPaymentId && totalAmountPaidPaise > 0) {
        const voucherLines: Array<{
          accountId: string;
          debitAmount?: string;
          creditAmount?: string;
          particulars: string;
        }> = [
          {
            accountId: debitAccountId,
            debitAmount: formattedTotal,
            particulars: `Receipt #${baseReceiptNumber} (${paymentMethod})`,
          },
        ];

        if (totalDiscountAdjPaise > 0 || totalLateFeeAdjPaise > 0) {
          const feeRevenueAccountId = await getFeeRevenueClearingChartAccountId(
            school.id,
            tx,
          );
          if (totalDiscountAdjPaise > 0) {
            voucherLines.push({
              accountId: feeRevenueAccountId,
              debitAmount: (totalDiscountAdjPaise / 100).toFixed(2),
              particulars: `Counter Fee Deduction / Waiver #${baseReceiptNumber}`,
            });
          }
          if (totalLateFeeAdjPaise > 0) {
            voucherLines.push({
              accountId: feeRevenueAccountId,
              creditAmount: (totalLateFeeAdjPaise / 100).toFixed(2),
              particulars: `Counter Late Fee Assessment #${baseReceiptNumber}`,
            });
          }
        }

        if (effectiveCautionCreditPaise > 0) {
          const cautionAccountId = await getCautionDepositChartAccountId(school.id, tx);
          voucherLines.push({
            accountId: cautionAccountId,
            creditAmount: (effectiveCautionCreditPaise / 100).toFixed(2),
            particulars: `Refundable Caution Deposit #${baseReceiptNumber}`,
          });
        }

        if (receivableCreditPaise > 0) {
          voucherLines.push({
            accountId: creditAccountId,
            creditAmount: (receivableCreditPaise / 100).toFixed(2),
            particulars: `Student Receivable #${baseReceiptNumber}`,
          });
        }

        const postedVoucherRes = await postSystemVoucher({
          schoolId: school.id,
          voucherType: "RECEIPT",
          voucherDate: new Date(),
          narration: `Fee Collection Receipt #${baseReceiptNumber} (${paymentMethod})`,
          partyType: "STUDENT",
          partyId: resolvedStudentId ?? null,
          sourceType: "FEE_PAYMENT",
          sourceId: primaryPaymentId,
          bankAccountId: bankAccountId === "CASH" ? null : bankAccountId,
          instrumentNumber: paymentMethod === "CHEQUE" ? transactionReference : null,
          instrumentDate: paymentMethod === "CHEQUE" ? chequeDate : null,
          actorUserId: ctx.userId,
          lines: voucherLines,
          tx,
        });

        if (paymentMethod === "CHEQUE") {
          await recordChequeInstrument(
            school.id,
            {
              direction: "INWARD_FEE",
              chequeNumber: transactionReference || baseReceiptNumber,
              chequeDate: chequeDate || new Date().toISOString().slice(0, 10),
              isPostDated,
              drawnOnBank: drawnOnBank || null,
              amount: totalAmountPaid,
              partyType: "STUDENT",
              partyId: resolvedStudentId || null,
              partyName: studentDisplayInfo.studentName,
              studentFeeInvoiceIds: recordedInvoiceIds,
              bankAccountId: bankAccountId === "CASH" ? null : bankAccountId,
              voucherId: postedVoucherRes?.voucher?.id || null,
              paymentId: primaryPaymentId,
              createdById: ctx.userId,
            },
            tx,
          );
        }
      }

      if (resolvedStudentId) {
        await syncCarryForwardStatusForStudents(school.id, [resolvedStudentId], tx);
      }

      if (bankAccountId && bankAccountId !== "CASH") {
        await tx
          .update(bankAccounts)
          .set({
            currentBalance: sql`${bankAccounts.currentBalance} + ${formattedTotal}`,
            updatedAt: new Date(),
          })
          .where(and(eq(bankAccounts.id, bankAccountId), eq(bankAccounts.schoolId, school.id)));
      }

      await tx.insert(domainEvents).values({
        schoolId: school.id,
        aggregateId: primaryPaymentId,
        eventType: "FeePaidEvent",
        payload: {
          paymentId: primaryPaymentId,
          receiptNumber: baseReceiptNumber,
          studentId: resolvedStudentId,
          invoiceIds: recordedInvoiceIds,
          amountPaid: totalAmountPaid,
          paymentMode: paymentMethod,
          transactionReference: transactionReference || "",
        },
        status: "PENDING",
      });
    });

    if (primaryPaymentId && school?.id) {
      archiveReceiptPdfToS3(school.id, primaryPaymentId).catch((err) => {
        console.error("[ReceiptArchival] Background S3 archival error:", err);
      });
    }

    await invalidateFinanceOnPayment(
      school.id,
      items.map((i) => i.invoiceId),
    );

    const nowDateStr = new Date().toLocaleString("en-IN");

    return {
      success: true as const,
      receiptNumber: baseReceiptNumber,
      paymentId: primaryPaymentId,
      totalAmountPaid,
      paymentMethod,
      transactionReference,
      date: nowDateStr,
      items: receiptItems,
      receiptData: {
        schoolName: school.name || "SchoolMitra Campus",
        schoolAddress,
        schoolPhone,
        receiptNumber: baseReceiptNumber,
        date: nowDateStr,
        cashierName: ctx.email,
        student: {
          name: studentDisplayInfo.studentName,
          admissionNumber: studentDisplayInfo.admissionNumber,
          className: studentDisplayInfo.className,
        },
        items: receiptItems,
        totalAmountPaid,
        paymentMethod,
        transactionReference,
        remarks: remarks || undefined,
        paymentId: primaryPaymentId,
      },
    };
  } catch (error: any) {
    if (
      error?.code === "23505" ||
      error?.message?.includes("fee_payments_idempotency_unique_idx") ||
      error?.message?.includes("23505")
    ) {
      if (idempotencyKey && school?.id) {
        const recovered = await withTenant(school.id, async (tx) => {
          const existingPayments = await tx.query.feePayments.findMany({
            where: and(
              eq(feePayments.schoolId, school.id),
              eq(feePayments.idempotencyKey, idempotencyKey),
            ),
            with: { invoice: { with: { feeStructure: { with: { feeHead: true } } } } },
          });
          if (existingPayments.length === 0 || !existingPayments[0]) return null;
          const stuInfo = await resolveStudentDisplayInfo(
            tx,
            school.id,
            existingPayments[0].studentId,
          );
          return { existingPayments, firstPayment: existingPayments[0], stuInfo };
        });

        if (recovered) {
          const { existingPayments, firstPayment, stuInfo } = recovered;
          const totalPaid = fromPaise(
            existingPayments.reduce((acc, p) => acc + toPaise(p.amountPaid), 0),
          );
          return {
            success: true as const,
            message: "Idempotent response: payment was already processed.",
            receiptNumber: firstPayment.receiptGroupId || firstPayment.receiptNumber,
            paymentId: firstPayment.id,
            totalAmountPaid: totalPaid,
            paymentMethod: firstPayment.paymentMethod,
            transactionReference: firstPayment.transactionReference || undefined,
            date: firstPayment.paymentDate.toLocaleString("en-IN"),
            items: existingPayments.map((p) => ({
              feeHeadName: p.invoice?.feeStructure?.feeHead?.name || "Fee Invoice",
              invoiceNumber: p.invoice?.invoiceNumber || "N/A",
              term: p.invoice?.term || "ANNUAL",
              grossAmount: fromPaise(toPaise(p.invoice?.grossAmount ?? p.amountPaid)),
              discountAmount: fromPaise(toPaise(p.invoice?.discountAmount)),
              lateFeeAmount: fromPaise(toPaise(p.invoice?.lateFeeAmount)),
              amountPaid: fromPaise(toPaise(p.amountPaid)),
              balanceRemaining: fromPaise(toPaise(p.invoice?.balanceAmount)),
            })),
            receiptData: {
              schoolName: school?.name || "SchoolMitra Campus",
              schoolAddress,
              schoolPhone,
              receiptNumber: firstPayment.receiptGroupId || firstPayment.receiptNumber,
              date: firstPayment.paymentDate
                ? new Date(firstPayment.paymentDate).toISOString()
                : new Date().toISOString(),
              cashierName: ctx?.email || "Cashier",
              student: {
                name: stuInfo.studentName,
                admissionNumber: stuInfo.admissionNumber,
                className: stuInfo.className,
              },
              items: existingPayments.map((p) => ({
                feeHeadName: p.invoice?.feeStructure?.feeHead?.name || "Fee Invoice",
                invoiceNumber: p.invoice?.invoiceNumber || "N/A",
                term: p.invoice?.term || "ANNUAL",
                grossAmount: fromPaise(toPaise(p.invoice?.grossAmount ?? p.amountPaid)),
                discountAmount: fromPaise(toPaise(p.invoice?.discountAmount)),
                lateFeeAmount: fromPaise(toPaise(p.invoice?.lateFeeAmount)),
                amountPaid: fromPaise(toPaise(p.amountPaid)),
                balanceRemaining: fromPaise(toPaise(p.invoice?.balanceAmount)),
              })),
              totalAmountPaid: totalPaid,
              paymentMethod: firstPayment.paymentMethod,
              transactionReference: firstPayment.transactionReference,
              remarks: firstPayment.remarks,
              paymentId: firstPayment.id,
            },
          };
        }
      }
    }

    return {
      success: false as const,
      message: error.message || "Failed to process payment.",
    };
  }
}

export async function processManualPaymentForActor(input: {
  invoiceId: string;
  amountPaid: number | string;
  paymentMethod: string;
  transactionReference?: string | null | undefined;
  remarks?: string | null | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const amountPaidPaise = toPaise(input.amountPaid);
  if (!input.invoiceId || amountPaidPaise <= 0 || !input.paymentMethod) {
    return { success: false as const, message: "Missing or invalid required fields" };
  }

  const amountPaid = fromPaise(amountPaidPaise);
  const receiptNumber = `REC-${new Date().getFullYear()}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;

  await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, new Date(), tx);

    const [invoice] = await tx
      .select()
      .from(feeInvoices)
      .where(and(eq(feeInvoices.id, input.invoiceId), eq(feeInvoices.schoolId, school.id)))
      .for("update");

    if (!invoice) throw new Error("Invoice not found");

    const currentPaidPaise = toPaise(invoice.paidAmount);
    const netPaise = toPaise(invoice.netAmount);
    const outstandingPaise = Math.max(0, netPaise - currentPaidPaise);
    if (amountPaidPaise > outstandingPaise) {
      throw new Error(
        `Payment amount ₹${amountPaid.toFixed(2)} exceeds outstanding balance ₹${fromPaise(outstandingPaise).toFixed(2)}`,
      );
    }

    const newPaidPaise = currentPaidPaise + amountPaidPaise;
    const newBalancePaise = Math.max(0, netPaise - newPaidPaise);
    const newStatus =
      newBalancePaise <= 0 ? "PAID" : newPaidPaise > 0 ? "PARTIAL" : invoice.status;

    const [payment] = await tx
      .insert(feePayments)
      .values({
        receiptNumber,
        schoolId: invoice.schoolId,
        studentId: invoice.studentId,
        feeInvoiceId: invoice.id,
        amountPaid: (amountPaidPaise / 100).toFixed(2),
        paymentMethod: input.paymentMethod as any,
        transactionReference: input.transactionReference || null,
        paymentDate: new Date(),
        remarks: input.remarks || null,
        collectedById: ctx.userId,
      })
      .returning({ id: feePayments.id });

    await tx
      .update(feeInvoices)
      .set({
        paidAmount: (newPaidPaise / 100).toFixed(2),
        balanceAmount: (newBalancePaise / 100).toFixed(2),
        status: newStatus as any,
        updatedAt: new Date(),
      })
      .where(and(eq(feeInvoices.id, invoice.id), eq(feeInvoices.schoolId, school.id)));

    const [cashAcctId, arAcctId] = await Promise.all([
      getCashMainChartAccountId(school.id, tx),
      getStudentReceivableChartAccountId(school.id, tx),
    ]);

    await postSystemVoucher({
      schoolId: school.id,
      voucherType: "RECEIPT",
      voucherDate: new Date(),
      narration: `Fee Receipt #${receiptNumber} (${input.paymentMethod})`,
      partyType: "STUDENT",
      partyId: invoice.studentId,
      sourceType: "FEE_PAYMENT",
      sourceId: payment?.id || receiptNumber,
      actorUserId: ctx.userId,
      lines: [
        {
          accountId: cashAcctId,
          debitAmount: (amountPaidPaise / 100).toFixed(2),
          particulars: `Fee Collection ${receiptNumber}`,
        },
        {
          accountId: arAcctId,
          creditAmount: (amountPaidPaise / 100).toFixed(2),
          particulars: `Invoice ${invoice.invoiceNumber}`,
        },
      ],
      tx,
    });

    await syncCarryForwardStatusForStudents(school.id, [invoice.studentId], tx);
  });

  await invalidateFinanceOnPayment(school.id, [input.invoiceId]);
  return { success: true as const, receiptNumber };
}

export async function getFeeChallansPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const [challans, unpaidInvoicesRaw] = await withTenant(school.id, (tx) =>
    Promise.all([
      tx.query.feeChallans.findMany({
        where: eq(feeChallans.schoolId, school.id),
        with: {
          student: true,
          invoice: { with: { feeStructure: { with: { feeHead: true } } } },
        },
        orderBy: [desc(feeChallans.createdAt)],
        limit: 100,
      }),
      tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, school.id),
          inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
        ),
        with: { student: true },
        orderBy: [desc(feeInvoices.dueDate)],
        limit: 50,
      }),
    ]),
  );

  return {
    userRole: ctx.role,
    schoolName: school.name,
    mappedChallans: challans.map((ch) => {
      const fn = decryptData(ch.student?.firstNameEncrypted) || "";
      const ln = decryptData(ch.student?.lastNameEncrypted) || "";
      return {
        id: ch.id,
        challanNumber: ch.challanNumber,
        studentId: ch.studentId,
        studentName: `${fn} ${ln}`.trim() || "Student",
        admissionNumber: ch.student?.admissionNumber || "N/A",
        feeHeadName: ch.invoice?.feeStructure?.feeHead?.name || "Tuition Fee",
        invoiceNumber: ch.invoice?.invoiceNumber || "N/A",
        dueDate: ch.dueDate
          ? new Date(ch.dueDate).toISOString()
          : new Date().toISOString(),
        amount: parseFloat(ch.amount),
        status: ch.status,
        referenceNumber: ch.referenceNumber || undefined,
      };
    }),
    mappedUnpaidInvoices: unpaidInvoicesRaw.map((inv) => {
      const fn = decryptData(inv.student?.firstNameEncrypted) || "";
      const ln = decryptData(inv.student?.lastNameEncrypted) || "";
      return {
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        studentName: `${fn} ${ln}`.trim() || "Student",
        admissionNumber: inv.student?.admissionNumber || "N/A",
        balanceAmount: parseFloat(inv.balanceAmount),
      };
    }),
  };
}

export async function generateChallanForActor(input: {
  invoiceId: string;
  dueDate: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  if (!input.invoiceId || !input.dueDate) {
    return { success: false as const, message: "Invoice and Due Date are required" };
  }

  return await withTenant(school.id, async (tx) => {
    const invoice = await tx.query.feeInvoices.findFirst({
      where: and(eq(feeInvoices.id, input.invoiceId), eq(feeInvoices.schoolId, school.id)),
    });

    if (!invoice) return { success: false as const, message: "Invoice not found" };
    if (
      ["PAID", "CANCELLED", "WAIVED"].includes(invoice.status) ||
      parseFloat(invoice.balanceAmount || "0") <= 0
    ) {
      return {
        success: false as const,
        message: "Cannot generate challan for a paid, cancelled, or zero-balance invoice.",
      };
    }

    const challanNumber = `CHL-${new Date().getFullYear()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

    await tx.insert(feeChallans).values({
      schoolId: school.id,
      challanNumber,
      studentId: invoice.studentId,
      feeInvoiceId: invoice.id,
      amount: invoice.balanceAmount,
      dueDate: new Date(input.dueDate),
      status: "GENERATED",
    });

    return {
      success: true as const,
      challanNumber,
      message: `Challan #${challanNumber} generated!`,
    };
  });
}

export async function clearChallanForActor(input: {
  challanId: string;
  referenceNumber?: string | null | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const referenceNumber = input.referenceNumber?.trim() || null;
  const receiptNumber = `REC-CHL-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  const clearRes = await withTenant(school.id, async (tx) => {
    const challan = await tx.query.feeChallans.findFirst({
      where: and(eq(feeChallans.id, input.challanId), eq(feeChallans.schoolId, school.id)),
      with: { invoice: true },
    });

    if (!challan) return { success: false as const, message: "Challan not found" };
    if (challan.status === "CLEARED") {
      return { success: false as const, message: "Challan already cleared" };
    }

    await assertAcademicYearNotLocked(school.id, new Date(), tx);

    const invoice = challan.invoice;
    const clearedAmount = parseFloat(challan.amount);

    await tx
      .update(feeChallans)
      .set({
        status: "CLEARED",
        clearedAt: new Date(),
        referenceNumber,
        updatedAt: new Date(),
      })
      .where(and(eq(feeChallans.id, challan.id), eq(feeChallans.schoolId, school.id)));

    const [payment] = await tx
      .insert(feePayments)
      .values({
        receiptNumber,
        schoolId: school.id,
        studentId: challan.studentId,
        feeInvoiceId: challan.feeInvoiceId,
        amountPaid: challan.amount,
        paymentMethod: "CASH",
        transactionReference: `Bank Challan #${challan.challanNumber}`,
        paymentDate: new Date(),
        remarks: `Cleared via Bank Challan. Ref: ${referenceNumber || "Direct"}`,
        collectedById: ctx.userId,
      })
      .returning();
    if (!payment) throw new Error("Failed to record payment.");

    if (invoice) {
      const newPaid = parseFloat(invoice.paidAmount) + clearedAmount;
      const newBalance = Math.max(0, parseFloat(invoice.netAmount) - newPaid);
      await tx
        .update(feeInvoices)
        .set({
          paidAmount: newPaid.toFixed(2),
          balanceAmount: newBalance.toFixed(2),
          status: newBalance <= 0 ? "PAID" : "PARTIAL",
          updatedAt: new Date(),
        })
        .where(and(eq(feeInvoices.id, invoice.id), eq(feeInvoices.schoolId, school.id)));
    }

    let primaryBankId: string | null = null;
    const primaryBank = await tx.query.bankAccounts.findFirst({
      where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
    });

    if (primaryBank) {
      primaryBankId = primaryBank.id;
      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} + ${clearedAmount.toFixed(2)}`,
          updatedAt: new Date(),
        })
        .where(and(eq(bankAccounts.id, primaryBank.id), eq(bankAccounts.schoolId, school.id)));
    }

    const debitAccountId = primaryBankId
      ? await getBankAccountChartAccountId(school.id, primaryBankId, tx)
      : await getCashMainChartAccountId(school.id, tx);
    const creditAccountId = await getStudentReceivableChartAccountId(school.id, tx);

    await postSystemVoucher({
      schoolId: school.id,
      voucherType: "RECEIPT",
      voucherDate: new Date(),
      narration: `Bank Challan Clearance #${challan.challanNumber}`,
      partyType: "STUDENT",
      partyId: challan.studentId,
      sourceType: "FEE_PAYMENT",
      sourceId: payment.id,
      bankAccountId: primaryBankId,
      actorUserId: ctx.userId,
      lines: [
        {
          accountId: debitAccountId,
          debitAmount: challan.amount,
          particulars: `Challan #${challan.challanNumber}`,
        },
        {
          accountId: creditAccountId,
          creditAmount: challan.amount,
          particulars: `Student Receivable #${challan.challanNumber}`,
        },
      ],
      tx,
    });

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "CLEAR_BANK_CHALLAN",
      entityType: "FEE_CHALLAN",
      entityId: challan.id,
      newData: {
        receiptNumber,
        clearedAmount,
        paymentId: payment.id,
        bankAccountId: primaryBankId,
      },
      reason: `Bank challan ${challan.challanNumber} cleared and credited to bank account`,
      performedById: ctx.userId,
    });

    return {
      success: true as const,
      challanNumber: challan.challanNumber,
      invoiceId: invoice?.id,
    };
  });

  if (!clearRes.success) return clearRes;

  await invalidateFinanceOnPayment(
    school.id,
    clearRes.invoiceId ? [clearRes.invoiceId] : undefined,
  );
  return {
    success: true as const,
    message: `Challan #${clearRes.challanNumber} cleared successfully.`,
  };
}

export async function getGenerateDueSlipPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [activeYear, allClasses] = await Promise.all([
      tx.query.academicYears.findFirst({
        where: and(eq(academicYears.schoolId, school.id), eq(academicYears.isActive, true)),
      }),
      tx.query.classes.findMany({
        where: eq(classes.schoolId, school.id),
        orderBy: [asc(classes.sortOrder)],
      }),
    ]);
    return { userRole: ctx.role, activeYear, allClasses };
  });
}

export async function createDueSlipBatchForActor(input: {
  classId?: string | null | undefined;
  academicYearId: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  if (!input.academicYearId) {
    return { success: false as const, message: "Academic Year is required" };
  }

  const batchNumber = `SLIP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;

  const slipCount = await withTenant(school.id, async (tx) => {
    const pendingInvoices = await tx.query.feeInvoices.findMany({
      where: and(
        eq(feeInvoices.schoolId, school.id),
        eq(feeInvoices.academicYearId, input.academicYearId),
        inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
      ),
      with: { student: { columns: { currentClassId: true } } },
    });

    const filtered =
      input.classId && input.classId !== "ALL"
        ? pendingInvoices.filter((inv) => inv.student?.currentClassId === input.classId)
        : pendingInvoices;

    await tx.insert(feeDueSlips).values({
      schoolId: school.id,
      batchNumber,
      classId: !input.classId || input.classId === "ALL" ? null : input.classId,
      academicYearId: input.academicYearId,
      slipCount: filtered.length,
      status: "GENERATED",
      generatedById: ctx.userId,
    });

    return filtered.length;
  });

  return {
    success: true as const,
    message: `Batch #${batchNumber} generated with ${slipCount} demand slips!`,
    batchNumber,
    slipCount,
  };
}

export async function getDueSlipHistoryPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const slips = await withTenant(school.id, (tx) =>
    tx.query.feeDueSlips.findMany({
      where: eq(feeDueSlips.schoolId, school.id),
      with: { class: true, academicYear: true, generatedBy: true },
      orderBy: [desc(feeDueSlips.createdAt)],
    }),
  );

  return { userRole: ctx.role, slips };
}

export async function sendDueReminderForActor(invoiceId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const invoice = await tx.query.feeInvoices.findFirst({
      where: and(eq(feeInvoices.id, invoiceId), eq(feeInvoices.schoolId, school.id)),
    });

    if (!invoice) {
      return { success: false as const, message: "Invoice not found" };
    }

    const now = new Date();
    await tx
      .update(feeInvoices)
      .set({ reminderSentD7: true, updatedAt: now })
      .where(and(eq(feeInvoices.id, invoice.id), eq(feeInvoices.schoolId, school.id)));

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "SEND_DUE_REMINDER",
      entityType: "FEE_INVOICE",
      entityId: invoice.id,
      previousData: { reminderSentD7: invoice.reminderSentD7 },
      newData: { reminderSentD7: true, sentAt: now.toISOString() },
      reason: `Payment reminder dispatched for Invoice #${invoice.invoiceNumber}`,
      performedById: ctx.userId,
    });

    return {
      success: true as const,
      message: `Payment reminder dispatched for Invoice #${invoice.invoiceNumber}`,
    };
  });
}

export async function triggerFeeRemindersForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const sent = await processSchoolFeeReminders(school.id);
  return { success: true as const, sent, skipped: 0 };
}
