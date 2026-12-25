import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { withTenant } from "@schoolmitra/database";
import {
  academicYears,
  accountLedgerTransactions,
  auditLogs,
  bankAccounts,
  classes,
  domainEvents,
  feeAuditLogs,
  feeCarryForwards,
  feeConcessions,
  feeInstallmentPlans,
  feeInvoices,
  feePayments,
  feeQueries,
  feeRefunds,
  paymentGatewayLogs,
  roles,
  schools,
  sections,
  students,
  userRoles,
  users,
} from "@schoolmitra/database/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { logFeeAuditEvent } from "@/lib/auditLogger";
import { getClientRequestContext } from "@/lib/requestContext";
import { computeSearchHash, decryptData } from "@/lib/encryption";
import { getCachedSchool } from "@/lib/schoolCache";
import {
  getCachedFinanceData,
  getOrComputeFinanceData,
  invalidateFinanceOnPayment,
  setCachedFinanceData,
} from "@/lib/financeCache";
import {
  assertAcademicYearNotLocked,
  getBankAccountChartAccountId,
  getCashMainChartAccountId,
  getCautionDepositChartAccountId,
  getGatewayFeesExpenseChartAccountId,
  getStudentReceivableChartAccountId,
} from "@/lib/chartOfAccountsEngine";
import { postSystemVoucher } from "@/lib/voucherPostingService";
import {
  createCarryForwardEntryAndInvoice,
  getCarriedFromYearIdsByStudent,
  syncCarryForwardStatusForStudents,
} from "@/lib/feeCarryForwardService";
import {
  createInstallmentPlan,
  decideFeeConcession,
  decideInstallmentPlan,
  getDefaulterList,
  getRteReimbursementClaims,
  requestFeeConcession,
} from "@/lib/feeHardeningService";
import { postRteClaimSettlementVoucher } from "@/lib/erpAccountingPostingService";
import {
  captureGatewayPayment,
  fetchGatewayOrderPayments,
  fetchGatewayPayment,
  refundGatewayPayment,
} from "@/lib/fees/razorpayGateway";
import {
  extractRazorpayPaymentId,
  finalizeOnlineSettlementPostCommit,
  findExistingPaymentsForGatewayTx,
  parseGatewayMetadata,
  settleOnlineGatewayOrder,
} from "@/lib/fees/onlinePaymentSettlementService";
import {
  createConcessionRequestSchema,
  createInstallmentPlanSchema,
  decideConcessionSchema,
  decideInstallmentPlanSchema,
  type CreateConcessionRequestInput,
  type CreateInstallmentPlanInput,
} from "@schoolmitra/validators";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidUuid(val?: string): val is string {
  return Boolean(val && UUID_REGEX.test(val));
}

function toPaise(val: string | number | null | undefined): number {
  if (val === null || val === undefined) return 0;
  const num = typeof val === "number" ? val : parseFloat(String(val));
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

function fromPaise(paise: number): string {
  return (paise / 100).toFixed(2);
}

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) || "";
  } catch {
    return "";
  }
}

export type FeeQueryStatusFilter =
  | "ALL"
  | "OPEN"
  | "ANSWERED"
  | "RESOLVED"
  | "ESCALATED"
  | "SLA_BREACHED";

export async function getFeesDashboardPageDataForActor(ayId?: string) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  const schoolRow = await getCachedSchool(schoolId);
  if (!schoolRow) return null;
  const activeSchool = { id: schoolRow.id, name: schoolRow.name };

  const masterConfig = await getOrComputeFinanceData<{
    activeSchool: { id: string; name: string };
    allAcademicYears: Array<{
      id: string;
      label: string;
      isActive: boolean;
      isLocked: boolean;
      startDate: string;
      endDate: string;
      lockReason: string | null;
    }>;
    allClasses: Array<{ id: string; displayName: string; sortOrder: number }>;
  }>(
    schoolId,
    "hub_master_config",
    async () =>
      withTenant(schoolId, async (tx) => {
        const masterRes = await tx.execute(sql`
          SELECT
            COALESCE((
              SELECT json_agg(
                json_build_object(
                  'id', ay.id,
                  'label', ay.label,
                  'isActive', ay.is_active,
                  'isLocked', COALESCE(ay.is_locked, false),
                  'startDate', ay.start_date,
                  'endDate', ay.end_date,
                  'lockReason', ay.lock_reason
                )
                ORDER BY ay.start_date DESC
              )
              FROM academic_years ay
              WHERE ay.school_id = ${schoolId}
            ), '[]'::json) AS years,
            COALESCE((
              SELECT json_agg(
                json_build_object(
                  'id', c.id,
                  'displayName', c.display_name,
                  'sortOrder', c.sort_order
                )
                ORDER BY c.sort_order ASC
              )
              FROM classes c
              WHERE c.school_id = ${schoolId}
            ), '[]'::json) AS classes
        `);
        const mRow = (masterRes.rows?.[0] || {}) as any;
        return {
          activeSchool,
          allAcademicYears: Array.isArray(mRow.years) ? mRow.years : [],
          allClasses: Array.isArray(mRow.classes) ? mRow.classes : [],
        };
      }),
    { ttlSeconds: 3600, tags: [`school:${schoolId}`] },
  );

  const { allAcademicYears, allClasses } = masterConfig;
  const selectedYear =
    (ayId ? allAcademicYears.find((ay) => ay.id === ayId) : null) ||
    allAcademicYears.find((ay) => ay.isActive) ||
    allAcademicYears[0];

  const selectedAyId = selectedYear?.id || "";
  const ayFilter = selectedAyId
    ? sql`AND fi.academic_year_id = ${selectedAyId}`
    : sql``;
  const notCarriedForwardFilter = !selectedAyId
    ? sql`AND NOT EXISTS (
        SELECT 1
        FROM fee_carry_forwards fcf
        JOIN fee_invoices cf_inv
          ON cf_inv.school_id = fcf.school_id
         AND cf_inv.student_id = fcf.student_id
         AND cf_inv.academic_year_id = fcf.to_academic_year_id
         AND cf_inv.invoice_number LIKE 'CF-%'
         AND cf_inv.deleted_at IS NULL
        WHERE fcf.school_id = fi.school_id
          AND fcf.student_id = fi.student_id
          AND fcf.from_academic_year_id = fi.academic_year_id
          AND fcf.status IN ('APPLIED', 'SETTLED')
      )`
    : sql``;

  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const days30Ago = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const days60Ago = new Date(now.getTime() - 60 * 24 * 60 * 60 * 1000);

  const [bands23Data, todayRow] = await Promise.all([
    getOrComputeFinanceData<any>(
      schoolId,
      "hub_bands23",
      async () =>
        withTenant(schoolId, async (tx) => {
          const aggRes = await tx.execute(sql`
            WITH invoice_kpis AS (
              SELECT
                COALESCE(SUM(CASE WHEN fi.status != 'CANCELLED' THEN fi.net_amount ELSE 0 END), 0)::float AS total_billed,
                COALESCE(SUM(CASE WHEN fi.status != 'CANCELLED' THEN fi.paid_amount ELSE 0 END), 0)::float AS total_collected,
                COALESCE(SUM(CASE WHEN fi.status NOT IN ('PAID', 'WAIVED', 'CANCELLED') AND CAST(fi.balance_amount AS numeric) > 0 THEN fi.balance_amount ELSE 0 END), 0)::float AS total_dues,
                COALESCE(SUM(CASE WHEN fi.status NOT IN ('PAID', 'WAIVED', 'CANCELLED') AND CAST(fi.balance_amount AS numeric) > 0 AND fi.due_date >= ${now} THEN fi.balance_amount ELSE 0 END), 0)::float AS aging_current,
                COALESCE(SUM(CASE WHEN fi.status NOT IN ('PAID', 'WAIVED', 'CANCELLED') AND CAST(fi.balance_amount AS numeric) > 0 AND fi.due_date < ${now} AND fi.due_date >= ${days30Ago} THEN fi.balance_amount ELSE 0 END), 0)::float AS aging_0_30,
                COALESCE(SUM(CASE WHEN fi.status NOT IN ('PAID', 'WAIVED', 'CANCELLED') AND CAST(fi.balance_amount AS numeric) > 0 AND fi.due_date < ${days30Ago} AND fi.due_date >= ${days60Ago} THEN fi.balance_amount ELSE 0 END), 0)::float AS aging_31_60,
                COALESCE(SUM(CASE WHEN fi.status NOT IN ('PAID', 'WAIVED', 'CANCELLED') AND CAST(fi.balance_amount AS numeric) > 0 AND fi.due_date < ${days60Ago} THEN fi.balance_amount ELSE 0 END), 0)::float AS aging_60_plus
              FROM fee_invoices fi
              WHERE fi.school_id = ${schoolId}
                AND fi.deleted_at IS NULL
                ${ayFilter}
                ${notCarriedForwardFilter}
            ),
            top_defaulters AS (
              SELECT
                fi.student_id AS "studentId",
                SUM(fi.balance_amount)::float AS "dueAmount",
                COUNT(fi.id)::int AS "invoiceCount",
                GREATEST(0, MAX(FLOOR(EXTRACT(EPOCH FROM (${now}::timestamptz - fi.due_date)) / 86400)))::int AS "daysOverdue",
                s.admission_number AS "admissionNumber",
                s.first_name_encrypted AS "firstNameEncrypted",
                s.last_name_encrypted AS "lastNameEncrypted",
                s.current_class_id AS "currentClassId"
              FROM fee_invoices fi
              JOIN students s ON s.id = fi.student_id
              WHERE fi.school_id = ${schoolId}
                AND fi.deleted_at IS NULL
                AND fi.status NOT IN ('PAID', 'WAIVED', 'CANCELLED')
                AND CAST(fi.balance_amount AS numeric) > 0
                ${ayFilter}
                ${notCarriedForwardFilter}
              GROUP BY fi.student_id, s.admission_number, s.first_name_encrypted, s.last_name_encrypted, s.current_class_id
              ORDER BY "dueAmount" DESC
              LIMIT 10
            ),
            recent_payments AS (
              SELECT
                fp.id,
                fp.receipt_number AS "receiptNumber",
                fp.student_id AS "studentId",
                fp.amount_paid::float AS amount,
                fp.payment_method AS "paymentMethod",
                fp.payment_date AS "paymentDate",
                s.admission_number AS "admissionNumber",
                s.first_name_encrypted AS "firstNameEncrypted",
                s.last_name_encrypted AS "lastNameEncrypted"
              FROM fee_payments fp
              JOIN fee_invoices fi ON fi.id = fp.fee_invoice_id
              JOIN students s ON s.id = fp.student_id
              WHERE fp.school_id = ${schoolId}
                AND fp.is_cancelled = false
                AND fp.status != 'REVERSED'
                ${ayFilter}
              ORDER BY fp.payment_date DESC, fp.id DESC
              LIMIT 10
            ),
            mode_breakdown AS (
              SELECT
                fp.payment_method AS mode,
                COALESCE(SUM(fp.amount_paid), 0)::float AS amount
              FROM fee_payments fp
              JOIN fee_invoices fi ON fi.id = fp.fee_invoice_id
              WHERE fp.school_id = ${schoolId}
                AND fp.is_cancelled = false
                AND fp.status != 'REVERSED'
                ${ayFilter}
              GROUP BY fp.payment_method
              ORDER BY amount DESC
            ),
            class_stats AS (
              SELECT
                s.current_class_id AS "classId",
                COALESCE(SUM(fi.net_amount), 0)::float AS billed,
                COALESCE(SUM(fi.paid_amount), 0)::float AS collected,
                COALESCE(SUM(CASE WHEN fi.status NOT IN ('PAID', 'WAIVED', 'CANCELLED') AND CAST(fi.balance_amount AS numeric) > 0 THEN fi.balance_amount ELSE 0 END), 0)::float AS due
              FROM fee_invoices fi
              JOIN students s ON s.id = fi.student_id
              WHERE fi.school_id = ${schoolId}
                AND fi.deleted_at IS NULL
                AND fi.status != 'CANCELLED'
                AND s.current_class_id IS NOT NULL
                ${ayFilter}
                ${notCarriedForwardFilter}
              GROUP BY s.current_class_id
            )
            SELECT
              (SELECT row_to_json(invoice_kpis) FROM invoice_kpis) AS invoice_kpis,
              COALESCE((SELECT json_agg(top_defaulters) FROM top_defaulters), '[]'::json) AS top_defaulters,
              COALESCE((SELECT json_agg(recent_payments) FROM recent_payments), '[]'::json) AS recent_payments,
              COALESCE((SELECT json_agg(mode_breakdown) FROM mode_breakdown), '[]'::json) AS mode_breakdown,
              COALESCE((SELECT json_agg(class_stats) FROM class_stats), '[]'::json) AS class_stats
          `);

          const row = (aggRes.rows?.[0] || {}) as any;
          const kpiRow = row.invoice_kpis || {};
          const classMap = new Map(allClasses.map((c) => [c.id, c.displayName]));

          const totalBilled = Number(kpiRow.total_billed || 0);
          const totalCollected = Number(kpiRow.total_collected || 0);
          const totalDues = Number(kpiRow.total_dues || 0);
          const overdue60Plus = Number(kpiRow.aging_60_plus || 0);
          const recoveryRate =
            totalBilled > 0 ? Math.round((totalCollected / totalBilled) * 100) : 0;

          const aging = {
            current: Number(kpiRow.aging_current || 0),
            days0to30: Number(kpiRow.aging_0_30 || 0),
            days31to60: Number(kpiRow.aging_31_60 || 0),
            days60plus: overdue60Plus,
          };

          const topDefaulters = (
            Array.isArray(row.top_defaulters) ? row.top_defaulters : []
          ).map((d: any) => {
            const fn = decryptData(d.firstNameEncrypted) || "";
            const ln = decryptData(d.lastNameEncrypted) || "";
            return {
              studentId: d.studentId,
              studentName: `${fn} ${ln}`.trim() || "Student",
              admissionNumber: d.admissionNumber || "N/A",
              className: d.currentClassId ? classMap.get(d.currentClassId) || "Class" : "Class",
              dueAmount: Number(d.dueAmount || 0),
              daysOverdue: Number(d.daysOverdue || 0),
              invoiceCount: Number(d.invoiceCount || 0),
            };
          });

          const recentPayments = (
            Array.isArray(row.recent_payments) ? row.recent_payments : []
          ).map((p: any) => {
            const fn = decryptData(p.firstNameEncrypted) || "";
            const ln = decryptData(p.lastNameEncrypted) || "";
            return {
              id: p.id,
              receiptNumber: p.receiptNumber,
              studentId: p.studentId,
              studentName: `${fn} ${ln}`.trim() || "Student",
              admissionNumber: p.admissionNumber || "N/A",
              amount: Number(p.amount || 0),
              paymentMethod: p.paymentMethod,
              paymentDate: p.paymentDate
                ? new Date(p.paymentDate).toISOString()
                : new Date().toISOString(),
            };
          });

          const rawModes: Array<{ mode: string; amount: number }> = Array.isArray(
            row.mode_breakdown,
          )
            ? row.mode_breakdown
            : [];
          const totalModeAmount = rawModes.reduce((acc, m) => acc + Number(m.amount || 0), 0);
          const modeBreakdown = rawModes.map((m) => {
            const amt = Number(m.amount || 0);
            return {
              mode: m.mode || "CASH",
              amount: amt,
              percentage: totalModeAmount > 0 ? Math.round((amt / totalModeAmount) * 100) : 0,
            };
          });

          const classOrderMap = new Map(allClasses.map((c) => [c.id, c.sortOrder]));
          const classStats = (Array.isArray(row.class_stats) ? row.class_stats : [])
            .map((cs: any) => {
              const billed = Number(cs.billed || 0);
              const collected = Number(cs.collected || 0);
              return {
                sortOrder: classOrderMap.get(cs.classId) ?? 999,
                className: classMap.get(cs.classId) || "Unknown",
                billed,
                collected,
                due: Number(cs.due || 0),
                rate: billed > 0 ? Math.round((collected / billed) * 100) : 0,
              };
            })
            .filter((s: any) => s.billed > 0 || s.collected > 0)
            .sort((a: any, b: any) => a.sortOrder - b.sortOrder)
            .map(({ sortOrder: _sortOrder, ...rest }: any) => rest);

          return {
            kpisBands23: {
              totalBilled,
              totalCollected,
              totalDues,
              recoveryRate,
              overdue60Plus,
            },
            aging,
            topDefaulters,
            recentPayments,
            modeBreakdown,
            classStats,
          };
        }),
      {
        params: selectedAyId,
        tags: [`school:${schoolId}`, `fin:payments:${schoolId}`, `fin:dues:${schoolId}`],
      },
    ),
    withTenant(schoolId, async (tx) => {
      const res = await tx.execute(sql`
        SELECT
          COALESCE(SUM(fp.amount_paid), 0)::float AS today_collected,
          COUNT(fp.id)::int AS today_count
        FROM fee_payments fp
        JOIN fee_invoices fi ON fi.id = fp.fee_invoice_id
        WHERE fp.school_id = ${schoolId}
          AND fi.school_id = ${schoolId}
          AND fp.is_cancelled = false
          AND fp.status != 'REVERSED'
          AND fp.payment_date >= ${todayStart}
          ${ayFilter}
      `);
      return (res.rows?.[0] || {}) as {
        today_collected?: number;
        today_count?: number;
      };
    }),
  ]);

  return {
    userRole: ctx.role,
    activeSchool: masterConfig.activeSchool,
    allAcademicYears,
    allClasses,
    selectedAyId,
    todayCollected: Number(todayRow.today_collected || 0),
    todayPaymentsCount: Number(todayRow.today_count || 0),
    ...bands23Data,
  };
}

export async function toggleAcademicYearFiscalLockForActor(input: {
  academicYearId: string;
  isLocked: boolean;
  reason: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const reason = input.reason?.trim();
  if (!reason) {
    return {
      success: false as const,
      message: "A mandatory justification reason is required for fiscal lock/unlock.",
    };
  }

  const reqCtx = getClientRequestContext();
  const lockRes = await withTenant(school.id, async (tx) => {
    const ay = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.id, input.academicYearId),
        eq(academicYears.schoolId, school.id),
      ),
    });

    if (!ay) {
      return {
        success: false as const,
        message: "Academic year not found for this school.",
      };
    }

    const now = new Date();
    await tx
      .update(academicYears)
      .set({
        isLocked: input.isLocked,
        lockedAt: input.isLocked ? now : null,
        lockedById: input.isLocked ? ctx.userId : null,
        lockReason: input.isLocked ? reason : null,
        updatedAt: now,
      })
      .where(and(eq(academicYears.id, ay.id), eq(academicYears.schoolId, school.id)));

    await tx.insert(auditLogs).values({
      userId: ctx.userId,
      userEmail: ctx.email || "super-admin@schoolmitra.internal",
      userRole: ctx.role,
      schoolId: school.id,
      action: "WRITE",
      tableName: "academic_years",
      recordId: ay.id,
      purposeId: "fiscal_governance",
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
      metadata: {
        action: input.isLocked ? "FISCAL_LOCK" : "FISCAL_UNLOCK",
        reason,
        academicYearLabel: ay.label,
      },
    });

    return { success: true as const, label: ay.label };
  });

  if (!lockRes.success) return lockRes;
  await invalidateFinanceOnPayment(school.id);

  return {
    success: true as const,
    message: `Academic year ${lockRes.label} ${input.isLocked ? "locked" : "unlocked"} successfully.`,
  };
}

export async function getDueFeesPageDataForActor(filters: {
  ayId?: string | undefined;
  classId?: string | undefined;
  sectionId?: string | undefined;
  feeHeadId?: string | undefined;
  term?: string | undefined;
  status?: string | undefined;
  dueDateFrom?: string | undefined;
  dueDateTo?: string | undefined;
  minDue?: string | undefined;
  maxDue?: string | undefined;
  bracket?: string | undefined;
  q?: string | undefined;
  cursor?: string | undefined;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);
  const schoolId = school.id;
  const PAGE_SIZE = 50;

  const ayId = isValidUuid(filters.ayId) ? filters.ayId : undefined;
  const classId = isValidUuid(filters.classId) ? filters.classId : undefined;
  const sectionId = isValidUuid(filters.sectionId) ? filters.sectionId : undefined;
  const feeHeadId = isValidUuid(filters.feeHeadId) ? filters.feeHeadId : undefined;

  const validTerms = ["MONTHLY", "QUARTERLY", "HALF_YEARLY", "ANNUAL", "ONE_TIME"];
  const term = filters.term && validTerms.includes(filters.term) ? filters.term : undefined;

  const validStatuses = [
    "UPCOMING",
    "DUE_TODAY",
    "OVERDUE",
    "PARTIAL",
    "PENDING",
    "WAIVED",
    "CANCELLED",
  ];
  const status =
    filters.status && validStatuses.includes(filters.status) ? filters.status : undefined;

  const validBrackets = ["0-30", "31-60", "60+"];
  const bracket =
    filters.bracket && validBrackets.includes(filters.bracket) ? filters.bracket : undefined;

  const dueDateFrom =
    filters.dueDateFrom && !isNaN(Date.parse(filters.dueDateFrom))
      ? new Date(`${filters.dueDateFrom.slice(0, 10)}T00:00:00.000Z`)
      : undefined;
  const dueDateTo =
    filters.dueDateTo && !isNaN(Date.parse(filters.dueDateTo))
      ? new Date(`${filters.dueDateTo.slice(0, 10)}T23:59:59.999Z`)
      : undefined;

  const minDueNum =
    filters.minDue !== undefined && filters.minDue !== "" ? Number(filters.minDue) : undefined;
  const minDue = minDueNum !== undefined && !isNaN(minDueNum) ? minDueNum : undefined;

  const maxDueNum =
    filters.maxDue !== undefined && filters.maxDue !== "" ? Number(filters.maxDue) : undefined;
  const maxDue = maxDueNum !== undefined && !isNaN(maxDueNum) ? maxDueNum : undefined;

  const q = filters.q?.trim() || "";

  let cursorDate: Date | undefined;
  let cursorId: string | undefined;
  if (filters.cursor && filters.cursor.includes("|")) {
    const [rawDate, rawId] = filters.cursor.split("|");
    if (rawDate && rawId && !isNaN(Date.parse(rawDate)) && isValidUuid(rawId)) {
      cursorDate = new Date(rawDate);
      cursorId = rawId;
    }
  }

  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setUTCHours(0, 0, 0, 0);
  const todayEnd = new Date(now);
  todayEnd.setUTCHours(23, 59, 59, 999);

  const ayFilter = ayId ? sql`AND fi.academic_year_id = ${ayId}::uuid` : sql``;
  const classFilter = classId ? sql`AND s.current_class_id = ${classId}::uuid` : sql``;
  const sectionFilter = sectionId
    ? sql`AND s.current_section_id = ${sectionId}::uuid`
    : sql``;
  const feeHeadFilter = feeHeadId ? sql`AND fs.fee_head_id = ${feeHeadId}::uuid` : sql``;
  const termFilter = term ? sql`AND fi.term = ${term}` : sql``;
  const dateFromFilter = dueDateFrom ? sql`AND fi.due_date >= ${dueDateFrom}` : sql``;
  const dateToFilter = dueDateTo ? sql`AND fi.due_date <= ${dueDateTo}` : sql``;
  const minDueFilter =
    minDue !== undefined ? sql`AND CAST(fi.balance_amount AS numeric) >= ${minDue}` : sql``;
  const maxDueFilter =
    maxDue !== undefined ? sql`AND CAST(fi.balance_amount AS numeric) <= ${maxDue}` : sql``;

  let statusFilter = sql`AND fi.status IN ('PENDING', 'PARTIAL', 'OVERDUE') AND CAST(fi.balance_amount AS numeric) > 0`;
  if (status === "UPCOMING") {
    statusFilter = sql`AND fi.status IN ('PENDING', 'PARTIAL') AND fi.due_date > ${todayEnd} AND CAST(fi.balance_amount AS numeric) > 0`;
  } else if (status === "DUE_TODAY") {
    statusFilter = sql`AND fi.status IN ('PENDING', 'PARTIAL', 'OVERDUE') AND fi.due_date >= ${todayStart} AND fi.due_date <= ${todayEnd} AND CAST(fi.balance_amount AS numeric) > 0`;
  } else if (status === "OVERDUE") {
    statusFilter = sql`AND (fi.status = 'OVERDUE' OR (fi.status IN ('PENDING', 'PARTIAL') AND fi.due_date < ${todayStart})) AND CAST(fi.balance_amount AS numeric) > 0`;
  } else if (status === "PARTIAL") {
    statusFilter = sql`AND fi.status = 'PARTIAL' AND CAST(fi.balance_amount AS numeric) > 0`;
  } else if (status === "PENDING") {
    statusFilter = sql`AND fi.status = 'PENDING' AND CAST(fi.balance_amount AS numeric) > 0`;
  } else if (status === "WAIVED") {
    statusFilter = sql`AND fi.status = 'WAIVED'`;
  } else if (status === "CANCELLED") {
    statusFilter = sql`AND fi.status = 'CANCELLED'`;
  }

  let searchFilter = sql``;
  if (q.length > 0) {
    const normalizedQ = q.toLowerCase().replace(/\s+/g, " ");
    const fullHash = computeSearchHash(normalizedQ);
    const words = normalizedQ.split(" ").filter((w) => w.length >= 3);
    const prefixHashes = Array.from(
      new Set([
        ...(normalizedQ.length >= 3 ? [fullHash] : []),
        ...words.map((w) => computeSearchHash(w)),
      ]),
    );
    const likePattern = `%${q}%`;

    if (prefixHashes.length > 0) {
      const hashArraySql = sql.join(
        prefixHashes.map((h) => sql`${h}`),
        sql`, `,
      );
      searchFilter = sql`AND (
        s.name_prefix_hashes && ARRAY[${hashArraySql}]::text[]
        OR s.first_name_search_hash = ${fullHash}
        OR s.last_name_search_hash = ${fullHash}
        OR s.admission_number ILIKE ${likePattern}
        OR fi.invoice_number ILIKE ${likePattern}
      )`;
    } else {
      searchFilter = sql`AND (
        s.first_name_search_hash = ${fullHash}
        OR s.last_name_search_hash = ${fullHash}
        OR s.admission_number ILIKE ${likePattern}
        OR fi.invoice_number ILIKE ${likePattern}
      )`;
    }
  }

  const daysOverdueExpr = sql`GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (${now}::timestamptz - fi.due_date)) / 86400))`;

  let bracketFilter = sql``;
  let bracketPredicate = sql`TRUE`;
  if (bracket === "0-30") {
    bracketPredicate = sql`${daysOverdueExpr} <= 30`;
    bracketFilter = sql`AND ${bracketPredicate}`;
  } else if (bracket === "31-60") {
    bracketPredicate = sql`${daysOverdueExpr} > 30 AND ${daysOverdueExpr} <= 60`;
    bracketFilter = sql`AND ${bracketPredicate}`;
  } else if (bracket === "60+") {
    bracketPredicate = sql`${daysOverdueExpr} > 60`;
    bracketFilter = sql`AND ${bracketPredicate}`;
  }

  const cursorFilter =
    cursorDate && cursorId
      ? sql`AND (fi.due_date > ${cursorDate} OR (fi.due_date = ${cursorDate} AND fi.id > ${cursorId}::uuid))`
      : sql``;

  const notCarriedForwardFilter = !ayId
    ? sql`AND NOT EXISTS (
        SELECT 1
        FROM fee_carry_forwards fcf
        JOIN fee_invoices cf_inv
          ON cf_inv.school_id = fcf.school_id
         AND cf_inv.student_id = fcf.student_id
         AND cf_inv.academic_year_id = fcf.to_academic_year_id
         AND cf_inv.invoice_number LIKE 'CF-%'
         AND cf_inv.deleted_at IS NULL
        WHERE fcf.school_id = fi.school_id
          AND fcf.student_id = fi.student_id
          AND fcf.from_academic_year_id = fi.academic_year_id
          AND fcf.status IN ('APPLIED', 'SETTLED')
      )`
    : sql``;

  const data = await withTenant(schoolId, async (tx) => {
    const metaRes = await tx.execute(sql`
      SELECT
        COALESCE((
          SELECT json_agg(json_build_object('id', ay.id, 'label', ay.label, 'isActive', ay.is_active) ORDER BY ay.start_date DESC)
          FROM academic_years ay WHERE ay.school_id = ${schoolId}
        ), '[]'::json) AS academic_years,
        COALESCE((
          SELECT json_agg(json_build_object('id', c.id, 'label', c.display_name) ORDER BY c.sort_order ASC)
          FROM classes c WHERE c.school_id = ${schoolId}
        ), '[]'::json) AS classes,
        COALESCE((
          SELECT json_agg(json_build_object('id', sec.id, 'label', sec.name, 'classId', sec.class_id) ORDER BY sec.name ASC)
          FROM sections sec WHERE sec.school_id = ${schoolId}
        ), '[]'::json) AS sections,
        COALESCE((
          SELECT json_agg(json_build_object('id', fh.id, 'label', fh.name) ORDER BY fh.priority ASC, fh.name ASC)
          FROM fee_heads fh WHERE fh.school_id = ${schoolId} AND fh.deleted_at IS NULL
        ), '[]'::json) AS fee_heads
    `);

    const metaRow = (metaRes.rows?.[0] || {}) as any;

    const bucketsRes = await tx.execute(sql`
      SELECT
        COALESCE(SUM(fi.balance_amount), 0)::float AS total_due,
        COALESCE(SUM(CASE WHEN ${daysOverdueExpr} <= 30 THEN fi.balance_amount ELSE 0 END), 0)::float AS bracket_0_30,
        COALESCE(SUM(CASE WHEN ${daysOverdueExpr} > 30 AND ${daysOverdueExpr} <= 60 THEN fi.balance_amount ELSE 0 END), 0)::float AS bracket_31_60,
        COALESCE(SUM(CASE WHEN ${daysOverdueExpr} > 60 THEN fi.balance_amount ELSE 0 END), 0)::float AS bracket_60_plus,
        COUNT(*) FILTER (WHERE ${bracketPredicate})::int AS total_count
      FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      LEFT JOIN fee_structures fs ON fs.id = fi.fee_structure_id
      WHERE fi.school_id = ${schoolId}
        AND fi.deleted_at IS NULL
        ${ayFilter}
        ${classFilter}
        ${sectionFilter}
        ${feeHeadFilter}
        ${termFilter}
        ${statusFilter}
        ${dateFromFilter}
        ${dateToFilter}
        ${minDueFilter}
        ${maxDueFilter}
        ${searchFilter}
        ${notCarriedForwardFilter}
    `);

    const bRow = (bucketsRes.rows?.[0] || {}) as Record<string, number>;
    const bucketSummary = {
      totalDue: Number(bRow.total_due || 0),
      bracket0to30: Number(bRow.bracket_0_30 || 0),
      bracket31to60: Number(bRow.bracket_31_60 || 0),
      bracket60plus: Number(bRow.bracket_60_plus || 0),
      totalCount: Number(bRow.total_count || 0),
    };

    const rowsRes = await tx.execute(sql`
      SELECT
        fi.id,
        fi.invoice_number AS "invoiceNumber",
        fi.student_id AS "studentId",
        fi.due_date AS "dueDate",
        fi.balance_amount::float AS "balanceAmount",
        fi.late_fee_amount::float AS "lateFeeAmount",
        fi.status,
        fi.term,
        fi.reminder_sent_d7 AS "reminderSent",
        ${daysOverdueExpr}::int AS "daysOverdue",
        s.admission_number AS "admissionNumber",
        s.first_name_encrypted AS "firstNameEncrypted",
        s.last_name_encrypted AS "lastNameEncrypted",
        s.current_class_id AS "classId",
        c.display_name AS "className",
        sec.name AS "sectionName",
        fh.name AS "feeHeadName"
      FROM fee_invoices fi
      JOIN students s ON s.id = fi.student_id
      LEFT JOIN classes c ON c.id = s.current_class_id
      LEFT JOIN sections sec ON sec.id = s.current_section_id
      LEFT JOIN fee_structures fs ON fs.id = fi.fee_structure_id
      LEFT JOIN fee_heads fh ON fh.id = fs.fee_head_id
      WHERE fi.school_id = ${schoolId}
        AND fi.deleted_at IS NULL
        ${ayFilter}
        ${classFilter}
        ${sectionFilter}
        ${feeHeadFilter}
        ${termFilter}
        ${statusFilter}
        ${dateFromFilter}
        ${dateToFilter}
        ${minDueFilter}
        ${maxDueFilter}
        ${searchFilter}
        ${bracketFilter}
        ${notCarriedForwardFilter}
        ${cursorFilter}
      ORDER BY fi.due_date ASC, fi.id ASC
      LIMIT ${PAGE_SIZE + 1}
    `);

    const rawRows = (rowsRes.rows || []) as any[];
    const hasMore = rawRows.length > PAGE_SIZE;
    const pageRows = hasMore ? rawRows.slice(0, PAGE_SIZE) : rawRows;

    const items = pageRows.map((inv) => {
      const daysOverdue = Number(inv.daysOverdue || 0);
      let ageBracket: "0-30" | "31-60" | "60+" = "0-30";
      if (daysOverdue > 60) ageBracket = "60+";
      else if (daysOverdue > 30) ageBracket = "31-60";

      const fn = decryptData(inv.firstNameEncrypted) || "";
      const ln = decryptData(inv.lastNameEncrypted) || "";
      const studentName = `${fn} ${ln}`.trim() || "Student";

      return {
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        studentId: inv.studentId,
        studentName,
        admissionNumber: inv.admissionNumber || "N/A",
        className: inv.sectionName
          ? `${inv.className || "Class"} - ${inv.sectionName}`
          : inv.className || "Unassigned",
        classId: inv.classId || "",
        feeHeadName:
          inv.feeHeadName ||
          (typeof inv.invoiceNumber === "string" && inv.invoiceNumber.startsWith("CF-")
            ? "Carried Forward Balance"
            : "Tuition / General Fee"),
        dueDate: inv.dueDate
          ? new Date(inv.dueDate).toISOString()
          : new Date().toISOString(),
        balanceAmount: Number(inv.balanceAmount || 0),
        lateFeeAmount: Number(inv.lateFeeAmount || 0),
        daysOverdue,
        ageBracket,
        status: inv.status,
        term: inv.term,
        reminderSent: Boolean(inv.reminderSent),
      };
    });

    const lastItem = items[items.length - 1];
    const nextCursor = hasMore && lastItem ? `${lastItem.dueDate}|${lastItem.id}` : null;

    return {
      userRole: ctx.role,
      pageSize: PAGE_SIZE,
      items,
      bucketSummary,
      nextCursor,
      activeCursor: cursorId ? filters.cursor : undefined,
      academicYearsList: Array.isArray(metaRow.academic_years) ? metaRow.academic_years : [],
      classesList: Array.isArray(metaRow.classes) ? metaRow.classes : [],
      sectionsList: Array.isArray(metaRow.sections) ? metaRow.sections : [],
      feeHeadsList: Array.isArray(metaRow.fee_heads) ? metaRow.fee_heads : [],
      activeFilters: {
        ayId,
        classId,
        sectionId,
        feeHeadId,
        term,
        status,
        bracket,
        dueDateFrom: filters.dueDateFrom,
        dueDateTo: filters.dueDateTo,
        minDue: filters.minDue,
        maxDue: filters.maxDue,
        q: filters.q,
      },
    };
  });

  return data;
}

export async function getDefaulterListPageDataForActor(classId?: string) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const [rows, classRows] = await Promise.all([
    getDefaulterList(school.id, classId || undefined),
    withTenant(school.id, (tx) =>
      tx.query.classes.findMany({
        where: eq(classes.schoolId, school.id),
        columns: { id: true, displayName: true },
      }),
    ),
  ]);
  return { userRole: ctx.role, rows, classes: classRows, selectedClassId: classId || "" };
}

export async function getTransactionsPageDataForActor(params: {
  method?: string | undefined;
  q?: string | undefined;
  cursor?: string | undefined;
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  const qSearch = params.q?.trim() || "";
  const methodFilter = params.method && params.method !== "ALL" ? params.method : undefined;
  const cursorStr = params.cursor;
  const isFirstPage = !cursorStr;
  const filterKey = { method: methodFilter || "ALL", q: qSearch };

  if (isFirstPage) {
    const cachedDayBook = await getCachedFinanceData<{
      mappedTransactions: any[];
      totalCollected: number;
      schoolName: string;
      asOf: string;
    }>(schoolId, "day_book_page_1", filterKey);

    if (cachedDayBook) {
      return { userRole: ctx.role, ...cachedDayBook };
    }
  }

  const result = await withTenant(schoolId, async (tx) => {
    const whereClauses: any[] = [eq(feePayments.schoolId, schoolId)];
    if (methodFilter) whereClauses.push(eq(feePayments.paymentMethod, methodFilter as any));
    if (cursorStr) whereClauses.push(sql`${feePayments.paymentDate} < ${new Date(cursorStr)}`);

    if (qSearch.length > 0) {
      const escapedQ = `%${qSearch}%`;
      const normQ = qSearch.toLowerCase().replace(/\s+/g, " ");
      const fullHash = computeSearchHash(normQ);

      const [matchedStudentRows, matchedInvoiceRows] = await Promise.all([
        tx
          .select({ id: students.id })
          .from(students)
          .where(
            and(
              eq(students.schoolId, schoolId),
              or(
                sql`${students.admissionNumber} ILIKE ${escapedQ}`,
                eq(students.firstNameSearchHash, fullHash),
                eq(students.lastNameSearchHash, fullHash),
              ),
            ),
          )
          .limit(200),
        tx
          .select({ id: feeInvoices.id })
          .from(feeInvoices)
          .where(
            and(
              eq(feeInvoices.schoolId, schoolId),
              sql`${feeInvoices.invoiceNumber} ILIKE ${escapedQ}`,
            ),
          )
          .limit(200),
      ]);

      const qOrConditions: any[] = [sql`${feePayments.receiptNumber} ILIKE ${escapedQ}`];
      if (matchedStudentRows.length > 0) {
        qOrConditions.push(
          inArray(
            feePayments.studentId,
            matchedStudentRows.map((s) => s.id),
          ),
        );
      }
      if (matchedInvoiceRows.length > 0) {
        qOrConditions.push(
          inArray(
            feePayments.feeInvoiceId,
            matchedInvoiceRows.map((i) => i.id),
          ),
        );
      }
      whereClauses.push(or(...qOrConditions));
    }

    const activeWhereClauses: any[] = [
      eq(feePayments.schoolId, schoolId),
      eq(feePayments.isCancelled, false),
      ...whereClauses.filter((_, idx) => idx > 0),
    ];

    const [activeSchool, payments, activeSumRows] = await Promise.all([
      tx.query.schools.findFirst({ where: eq(schools.id, schoolId) }),
      tx.query.feePayments.findMany({
        where: and(...whereClauses),
        with: {
          student: true,
          invoice: { with: { feeStructure: { with: { feeHead: true } } } },
          collectedBy: true,
        },
        orderBy: [desc(feePayments.paymentDate), desc(feePayments.id)],
        limit: 100,
      }),
      tx
        .select({ total: sql<string>`COALESCE(SUM(${feePayments.amountPaid}), 0)` })
        .from(feePayments)
        .where(and(...activeWhereClauses)),
    ]);

    if (!activeSchool) return null;

    const totalCollected = Math.round(toPaise(activeSumRows[0]?.total || "0")) / 100;
    const mappedTransactions = payments.map((p) => {
      const firstName = decryptData(p.student?.firstNameEncrypted) || "";
      const lastName = decryptData(p.student?.lastNameEncrypted) || "";
      return {
        id: p.id,
        receiptNumber: p.receiptNumber,
        receiptGroupId: p.receiptGroupId || null,
        invoiceNumber: p.invoice?.invoiceNumber || "N/A",
        studentId: p.studentId,
        studentName: `${firstName} ${lastName}`.trim() || "Student",
        admissionNumber: p.student?.admissionNumber || "N/A",
        feeHeadName: p.invoice?.feeStructure?.feeHead?.name || "Tuition Fee",
        term: p.invoice?.term || "ANNUAL",
        paymentMethod: p.paymentMethod,
        transactionReference: p.transactionReference,
        paymentDate: p.paymentDate
          ? new Date(p.paymentDate).toISOString()
          : new Date().toISOString(),
        amountPaid: toPaise(p.amountPaid) / 100,
        remarks: p.remarks,
        collectedByName: p.collectedBy?.email || undefined,
        grossAmount: p.invoice ? toPaise(p.invoice.grossAmount) / 100 : undefined,
        balanceRemaining: p.invoice ? toPaise(p.invoice.balanceAmount) / 100 : undefined,
        status: p.status || (p.isCancelled ? "REVERSED" : "ACTIVE"),
        isCancelled: Boolean(p.isCancelled || p.status === "REVERSED"),
        cancellationReason: p.cancellationReason || null,
      };
    });

    const asOf = new Date().toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
    });

    return {
      schoolName: activeSchool.name,
      mappedTransactions,
      totalCollected,
      asOf,
    };
  });

  if (!result) return null;

  if (isFirstPage) {
    await setCachedFinanceData(schoolId, "day_book_page_1", result, {
      tags: [`school:${schoolId}`, `fin:payments:${schoolId}`],
      params: filterKey,
    });
  }

  return { userRole: ctx.role, ...result };
}

export async function cancelTransactionForActor(input: {
  paymentId: string;
  reason: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const paymentId = input.paymentId;
  const reason = (input.reason || "").trim();
  if (!paymentId || !reason) {
    return {
      success: false as const,
      message: "Payment ID and a cancellation reason are required.",
    };
  }

  const txOutcome = await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, new Date(), tx);

    const [targetPayment] = await tx
      .select()
      .from(feePayments)
      .where(and(eq(feePayments.id, paymentId), eq(feePayments.schoolId, school.id)))
      .for("update");

    if (!targetPayment) {
      return { success: false as const, message: "Payment record not found." };
    }

    if (targetPayment.isCancelled || targetPayment.status === "REVERSED") {
      return {
        success: false as const,
        message: `Receipt #${targetPayment.receiptNumber} has already been cancelled/reversed.`,
      };
    }

    const paymentsToReverse = targetPayment.receiptGroupId
      ? await tx
          .select()
          .from(feePayments)
          .where(
            and(
              eq(feePayments.schoolId, school.id),
              eq(feePayments.receiptGroupId, targetPayment.receiptGroupId),
              eq(feePayments.isCancelled, false),
            ),
          )
          .for("update")
      : [targetPayment];

    const effectivePayments =
      paymentsToReverse.length > 0 ? paymentsToReverse : [targetPayment];
    const now = new Date();
    let totalReversedPaise = 0;
    const reversedInvoiceIds: string[] = [];
    const reversedPaymentIds: string[] = [];

    for (const p of effectivePayments) {
      const amountToReversePaise = toPaise(p.amountPaid);
      totalReversedPaise += amountToReversePaise;
      reversedPaymentIds.push(p.id);

      if (p.feeInvoiceId) {
        const [lockedInvoice] = await tx
          .select()
          .from(feeInvoices)
          .where(and(eq(feeInvoices.id, p.feeInvoiceId), eq(feeInvoices.schoolId, school.id)))
          .for("update");

        if (lockedInvoice) {
          reversedInvoiceIds.push(lockedInvoice.id);
          const netPaise = toPaise(lockedInvoice.netAmount);
          const prevPaidPaise = toPaise(lockedInvoice.paidAmount);
          const prevBalPaise = toPaise(lockedInvoice.balanceAmount);

          const revertedPaidPaise = Math.max(0, prevPaidPaise - amountToReversePaise);
          const revertedBalancePaise = Math.min(netPaise, prevBalPaise + amountToReversePaise);
          const isPastDue =
            lockedInvoice.dueDate && new Date(lockedInvoice.dueDate).getTime() < now.getTime();
          const revertedStatus =
            revertedBalancePaise >= netPaise
              ? isPastDue
                ? "OVERDUE"
                : "PENDING"
              : "PARTIAL";

          await tx
            .update(feeInvoices)
            .set({
              paidAmount: (revertedPaidPaise / 100).toFixed(2),
              balanceAmount: (revertedBalancePaise / 100).toFixed(2),
              status: revertedStatus as any,
              updatedAt: now,
            })
            .where(
              and(eq(feeInvoices.id, lockedInvoice.id), eq(feeInvoices.schoolId, school.id)),
            );
        }
      }

      await tx
        .update(feePayments)
        .set({
          status: "REVERSED",
          isCancelled: true,
          cancelledAt: now,
          cancelledById: ctx.userId,
          cancellationReason: reason,
          remarks: p.remarks
            ? `${p.remarks} | CANCELLED: ${reason}`
            : `CANCELLED: ${reason}. Original receipt: ${p.receiptNumber}.`,
          updatedAt: now,
        })
        .where(and(eq(feePayments.id, p.id), eq(feePayments.schoolId, school.id)));

      await logFeeAuditEvent(tx, {
        schoolId: school.id,
        action: "RECEIPT_CANCELLED",
        entityType: "FEE_PAYMENT",
        entityId: p.id,
        previousData: {
          receiptNumber: p.receiptNumber,
          receiptGroupId: p.receiptGroupId,
          amountPaid: p.amountPaid,
          paymentMethod: p.paymentMethod,
          invoiceId: p.feeInvoiceId,
          status: p.status,
          isCancelled: p.isCancelled,
        },
        newData: {
          status: "REVERSED",
          isCancelled: true,
          cancelledAt: now.toISOString(),
          cancelledById: ctx.userId,
          cancellationReason: reason,
        },
        reason,
        performedById: ctx.userId,
      });
    }

    const originalLedgers = await tx.query.accountLedgerTransactions.findMany({
      where: and(
        eq(accountLedgerTransactions.schoolId, school.id),
        inArray(accountLedgerTransactions.sourceType, ["FEE_PAYMENT", "FEE_COLLECTION"]),
        inArray(accountLedgerTransactions.sourceId, reversedPaymentIds),
      ),
    });

    const bankAccountId =
      originalLedgers.find((l) => l.bankAccountId)?.bankAccountId || null;

    let gatewayLog = null;
    if (targetPayment.transactionReference) {
      gatewayLog = await tx.query.paymentGatewayLogs.findFirst({
        where: and(
          eq(paymentGatewayLogs.schoolId, school.id),
          or(
            eq(paymentGatewayLogs.gatewayPaymentId, targetPayment.transactionReference),
            eq(paymentGatewayLogs.gatewayOrderId, targetPayment.transactionReference),
          ),
        ),
      });
    }

    const feePaise = gatewayLog ? toPaise((gatewayLog as any).feeAmount) : 0;
    const netPaise = Math.max(0, totalReversedPaise - feePaise);

    const debitAccountId = await getStudentReceivableChartAccountId(school.id, tx);
    const creditAccountId = bankAccountId
      ? await getBankAccountChartAccountId(school.id, bankAccountId, tx)
      : await getCashMainChartAccountId(school.id, tx);
    const gatewayFeesExpenseAccountId = await getGatewayFeesExpenseChartAccountId(
      school.id,
      tx,
    );

    const receiptLabel = targetPayment.receiptGroupId || targetPayment.receiptNumber;

    if (feePaise > 0) {
      await postSystemVoucher({
        schoolId: school.id,
        voucherType: "JOURNAL",
        voucherDate: now,
        narration: `Mirrored Reversal of Fee Receipt #${receiptLabel}. Reason: ${reason}`,
        partyType: "STUDENT",
        partyId: targetPayment.studentId,
        sourceType: "REFUND",
        sourceId: targetPayment.id,
        bankAccountId,
        actorUserId: ctx.userId,
        lines: [
          {
            accountId: debitAccountId,
            debitAmount: ((netPaise + feePaise) / 100).toFixed(2),
            particulars: `Reversal Receivable #${receiptLabel}`,
          },
          {
            accountId: creditAccountId,
            creditAmount: (netPaise / 100).toFixed(2),
            particulars: `Reversal Net #${receiptLabel}`,
          },
          {
            accountId: gatewayFeesExpenseAccountId,
            creditAmount: (feePaise / 100).toFixed(2),
            particulars: `Reversal Gateway Fee #${receiptLabel}`,
          },
        ],
        tx,
      });

      if (bankAccountId) {
        await tx
          .update(bankAccounts)
          .set({
            currentBalance: sql`${bankAccounts.currentBalance} - ${(netPaise / 100).toFixed(2)}`,
            updatedAt: now,
          })
          .where(and(eq(bankAccounts.id, bankAccountId), eq(bankAccounts.schoolId, school.id)));
      }
    } else {
      const reversedFormatted = (totalReversedPaise / 100).toFixed(2);
      await postSystemVoucher({
        schoolId: school.id,
        voucherType: "JOURNAL",
        voucherDate: now,
        narration: `Reversal of Fee Receipt #${receiptLabel}. Reason: ${reason}`,
        partyType: "STUDENT",
        partyId: targetPayment.studentId,
        sourceType: "REFUND",
        sourceId: targetPayment.id,
        bankAccountId,
        actorUserId: ctx.userId,
        lines: [
          {
            accountId: debitAccountId,
            debitAmount: reversedFormatted,
            particulars: `Reversal Receivable #${receiptLabel}`,
          },
          {
            accountId: creditAccountId,
            creditAmount: reversedFormatted,
            particulars: `Reversal Payout #${receiptLabel}`,
          },
        ],
        tx,
      });

      if (bankAccountId) {
        await tx
          .update(bankAccounts)
          .set({
            currentBalance: sql`${bankAccounts.currentBalance} - ${reversedFormatted}`,
            updatedAt: now,
          })
          .where(and(eq(bankAccounts.id, bankAccountId), eq(bankAccounts.schoolId, school.id)));
      }
    }

    await syncCarryForwardStatusForStudents(school.id, [targetPayment.studentId], tx);

    await tx.insert(domainEvents).values({
      schoolId: school.id,
      aggregateId: targetPayment.id,
      eventType: "FeePaymentReversedEvent",
      payload: {
        paymentId: targetPayment.id,
        receiptNumber: receiptLabel,
        reversedPaymentIds,
        invoiceIds: reversedInvoiceIds,
        studentId: targetPayment.studentId,
        amountReversed: totalReversedPaise / 100,
        reason,
        cancelledById: ctx.userId,
      },
      status: "PENDING",
    });

    return {
      success: true as const,
      receiptLabel,
      reversedCount: effectivePayments.length,
      reversedInvoiceIds,
      studentId: targetPayment.studentId,
    };
  });

  if (!txOutcome.success) return txOutcome;

  await invalidateFinanceOnPayment(
    school.id,
    txOutcome.reversedInvoiceIds.length > 0 ? txOutcome.reversedInvoiceIds : undefined,
  );

  return {
    success: true as const,
    message:
      txOutcome.reversedCount > 1
        ? `Receipt group #${txOutcome.receiptLabel} (${txOutcome.reversedCount} items) successfully reversed and balances restored.`
        : `Receipt #${txOutcome.receiptLabel} successfully cancelled and balance restored to invoice.`,
  };
}

export async function getFeeAuditPageDataForActor(filters?: {
  action?: string | undefined;
  entityType?: string | undefined;
  q?: string | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  const [activeSchool, auditLogsRows, allInvoices] = await withTenant(schoolId, (tx) =>
    Promise.all([
      tx.query.schools.findFirst({ where: eq(schools.id, schoolId) }),
      tx.query.feeAuditLogs.findMany({
        where: eq(feeAuditLogs.schoolId, schoolId),
        with: { performedBy: true },
        orderBy: [desc(feeAuditLogs.createdAt)],
        limit: 300,
      }),
      tx.query.feeInvoices.findMany({
        where: eq(feeInvoices.schoolId, schoolId),
        columns: {
          id: true,
          invoiceNumber: true,
          grossAmount: true,
          discountAmount: true,
          lateFeeAmount: true,
          taxAmount: true,
          netAmount: true,
          paidAmount: true,
          balanceAmount: true,
        },
      }),
    ]),
  );

  let filteredLogs = auditLogsRows;
  if (filters?.action) {
    filteredLogs = filteredLogs.filter((log) => log.action === filters.action);
  }
  if (filters?.entityType) {
    filteredLogs = filteredLogs.filter((log) => log.entityType === filters.entityType);
  }

  let arithmeticMismatchCount = 0;
  let balanceMismatchCount = 0;

  for (const inv of allInvoices) {
    const gross = parseFloat(inv.grossAmount || "0");
    const disc = parseFloat(inv.discountAmount || "0");
    const late = parseFloat(inv.lateFeeAmount || "0");
    const tax = parseFloat(inv.taxAmount || "0");
    const net = parseFloat(inv.netAmount || "0");
    const paid = parseFloat(inv.paidAmount || "0");
    const bal = parseFloat(inv.balanceAmount || "0");

    if (Math.abs(gross - disc + late + tax - net) > 0.05) {
      arithmeticMismatchCount++;
    }
    if (Math.abs(paid + bal - net) > 0.05) {
      balanceMismatchCount++;
    }
  }

  const mappedLogs = filteredLogs.map((l) => ({
    id: l.id,
    action: l.action,
    entityType: l.entityType,
    entityId: l.entityId,
    previousData: l.previousData,
    newData: l.newData,
    reason: l.reason || undefined,
    performedByName: l.performedBy?.email || undefined,
    createdAt: l.createdAt ? new Date(l.createdAt).toISOString() : new Date().toISOString(),
  }));

  return {
    userRole: ctx.role,
    schoolName: activeSchool?.name || school.name,
    mappedLogs,
    totalInvoicesAudited: allInvoices.length,
    totalIssues: arithmeticMismatchCount + balanceMismatchCount,
    arithmeticMismatchCount,
    balanceMismatchCount,
  };
}

export async function getFeeReportsPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  const reportData = await withTenant(school.id, async (tx) => {
    const activeYear = await tx.query.academicYears.findFirst({
      where: and(eq(academicYears.isActive, true), eq(academicYears.schoolId, school.id)),
    });

    if (!activeYear) return null;

    const [allPayments, allInvoices, carriedFromMap] = await Promise.all([
      tx.query.feePayments.findMany({
        where: and(
          eq(feePayments.schoolId, school.id),
          eq(feePayments.isCancelled, false),
          ne(feePayments.status, "REVERSED"),
        ),
        with: { invoice: true },
        orderBy: [desc(feePayments.paymentDate)],
      }),
      tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, school.id),
          eq(feeInvoices.academicYearId, activeYear.id),
          isNull(feeInvoices.deletedAt),
        ),
      }),
      getCarriedFromYearIdsByStudent(school.id, tx),
    ]);

    const pendingInvoices = allInvoices.filter(
      (i) =>
        ["PENDING", "PARTIAL", "OVERDUE"].includes(i.status) &&
        parseFloat(i.balanceAmount) > 0 &&
        !(i.academicYearId && carriedFromMap.get(i.studentId)?.has(i.academicYearId)),
    );

    const allStudentIds = Array.from(new Set(pendingInvoices.map((i) => i.studentId)));
    let mappedStudents: Record<string, { name: string; admissionNumber: string }> = {};
    if (allStudentIds.length > 0) {
      const s = await tx.query.students.findMany({
        where: and(eq(students.schoolId, school.id), inArray(students.id, allStudentIds)),
      });
      mappedStudents = s.reduce(
        (acc, student) => {
          acc[student.id] = {
            name: `${decryptData(student.firstNameEncrypted)} ${decryptData(student.lastNameEncrypted)}`.trim(),
            admissionNumber: student.admissionNumber,
          };
          return acc;
        },
        {} as Record<string, { name: string; admissionNumber: string }>,
      );
    }

    const collectionsByDate = allPayments.reduce(
      (acc, p) => {
        const dateStr =
          new Date(p.paymentDate).toISOString().split("T")[0] || "Unknown Date";
        acc[dateStr] = (acc[dateStr] || 0) + parseFloat(p.amountPaid);
        return acc;
      },
      {} as Record<string, number>,
    );

    const dailyCollectionData = Object.entries(collectionsByDate)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 10);

    const ageingBuckets = { "0_30": 0, "31_60": 0, "61_90": 0, "90_plus": 0 };
    const today = new Date();
    const defaulterListForExport: Array<{
      Invoice: string;
      Student: string;
      AdmissionNo: string;
      DueDate: string;
      OverdueDays: number;
      Balance: number;
    }> = [];

    pendingInvoices.forEach((inv) => {
      const diffTime = Math.abs(today.getTime() - new Date(inv.dueDate).getTime());
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

      if (new Date(inv.dueDate) < today) {
        const balance = parseFloat(inv.balanceAmount);
        defaulterListForExport.push({
          Invoice: inv.invoiceNumber,
          Student: mappedStudents[inv.studentId]?.name || "Unknown",
          AdmissionNo: mappedStudents[inv.studentId]?.admissionNumber || "N/A",
          DueDate: new Date(inv.dueDate).toLocaleDateString(),
          OverdueDays: diffDays,
          Balance: balance,
        });

        if (diffDays <= 30) ageingBuckets["0_30"] += balance;
        else if (diffDays <= 60) ageingBuckets["31_60"] += balance;
        else if (diffDays <= 90) ageingBuckets["61_90"] += balance;
        else ageingBuckets["90_plus"] += balance;
      }
    });

    return { dailyCollectionData, ageingBuckets, defaulterListForExport };
  });

  if (!reportData) return null;
  return { userRole: ctx.role, ...reportData };
}

export async function getConcessionApprovalsPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  const [data, rteClaims] = await Promise.all([
    withTenant(school.id, async (tx) => {
      const [concessions, studentRows, yearRows, invoiceRows, bankAccountRows] =
        await Promise.all([
          tx.query.feeConcessions.findMany({
            where: eq(feeConcessions.schoolId, school.id),
            orderBy: [desc(feeConcessions.createdAt)],
          }),
          tx.query.students.findMany({
            where: and(eq(students.schoolId, school.id), eq(students.isActive, true)),
            columns: {
              id: true,
              admissionNumber: true,
              firstNameEncrypted: true,
              lastNameEncrypted: true,
            },
          }),
          tx.query.academicYears.findMany({
            where: eq(academicYears.schoolId, school.id),
            columns: { id: true, label: true, isActive: true },
          }),
          tx.query.feeInvoices.findMany({
            where: and(
              eq(feeInvoices.schoolId, school.id),
              isNull(feeInvoices.deletedAt),
              inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
            ),
            columns: { studentId: true, balanceAmount: true },
          }),
          tx.query.bankAccounts.findMany({
            where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
            columns: { id: true, bankName: true, accountName: true },
          }),
        ]);

      const studentMap = new Map(
        studentRows.map((s) => [
          s.id,
          {
            admissionNumber: s.admissionNumber,
            name:
              `${safeDecrypt(s.firstNameEncrypted)} ${safeDecrypt(s.lastNameEncrypted)}`.trim() ||
              "Student",
          },
        ]),
      );

      const balanceByStudent = new Map<string, number>();
      for (const inv of invoiceRows) {
        balanceByStudent.set(
          inv.studentId,
          (balanceByStudent.get(inv.studentId) || 0) + Number(inv.balanceAmount || 0),
        );
      }

      return {
        concessions: concessions.map((c) => {
          const st = c.studentId ? studentMap.get(c.studentId) : undefined;
          return {
            id: c.id,
            studentId: c.studentId || "",
            studentName: st?.name || "Student",
            admissionNumber: st?.admissionNumber || "—",
            concessionName: c.concessionName,
            concessionCategory: c.concessionCategory,
            concessionType: c.concessionType,
            discountPercentage: c.discountPercentage,
            discountAmount: c.discountAmount,
            approvalStatus: c.approvalStatus,
            decisionNotes: c.decisionNotes,
            currentPendingBalance: (
              (c.studentId ? balanceByStudent.get(c.studentId) : 0) || 0
            ).toFixed(2),
          };
        }),
        students: studentRows.map((s) => ({
          id: s.id,
          admissionNumber: s.admissionNumber,
          name:
            `${safeDecrypt(s.firstNameEncrypted)} ${safeDecrypt(s.lastNameEncrypted)}`.trim() ||
            "Student",
        })),
        currentAcademicYearId:
          yearRows.find((y) => y.isActive)?.id || yearRows[0]?.id || "",
        bankAccounts: bankAccountRows,
      };
    }),
    getRteReimbursementClaims(school.id),
  ]);

  return {
    userRole: ctx.role,
    canApprove: ctx.role === "PRINCIPAL" || ctx.role === "SUPER_ADMIN",
    canSettleRte:
      ctx.role === "SUPER_ADMIN" ||
      ctx.role === "SCHOOL_ADMIN" ||
      ctx.role === "ACCOUNTANT",
    ...data,
    rteClaims: rteClaims.map((r) => ({
      id: r.id,
      studentName: r.studentName,
      admissionNumber: r.admissionNumber,
      exemptedAmount: r.tuitionExemptedAmount,
      claimStatus: r.claimStatus,
    })),
  };
}

export async function requestConcessionForActor(input: CreateConcessionRequestInput) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const parsed = createConcessionRequestSchema.parse(input);
  const result = await requestFeeConcession(school.id, parsed, {
    userId: ctx.userId,
    email: ctx.email || "staff@schoolmitra.internal",
    role: ctx.role,
  });
  return { success: true as const, ...result };
}

export async function decideConcessionForActor(input: {
  concessionId: string;
  decision: "APPROVED" | "REJECTED";
  decisionNotes?: string | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
  const school = await requireSchool(ctx);
  const parsed = decideConcessionSchema.parse(input);
  const result = await decideFeeConcession(
    school.id,
    parsed.concessionId,
    parsed.decision,
    parsed.decisionNotes,
    {
      userId: ctx.userId,
      email: ctx.email || "principal@schoolmitra.internal",
      role: ctx.role,
    },
  );
  return { success: true as const, ...result };
}

export async function settleRteClaimFromApprovalsForActor(input: {
  claimId: string;
  receivedAmount: number;
  bankAccountId?: string | null | undefined;
  referenceNumber?: string | null | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);
  const res = await postRteClaimSettlementVoucher(
    school.id,
    {
      claimId: input.claimId,
      receivedAmount: input.receivedAmount,
      bankAccountId: input.bankAccountId || null,
      referenceNumber: input.referenceNumber || null,
    },
    ctx.userId,
  );
  return { success: true as const, ...res };
}

export async function getInstallmentPlansPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  const data = await withTenant(school.id, async (tx) => {
    const [plans, invoices, studentRows] = await Promise.all([
      tx.query.feeInstallmentPlans.findMany({
        where: eq(feeInstallmentPlans.schoolId, school.id),
        with: { items: true },
        orderBy: [desc(feeInstallmentPlans.createdAt)],
      }),
      tx.query.feeInvoices.findMany({
        where: and(
          eq(feeInvoices.schoolId, school.id),
          isNull(feeInvoices.deletedAt),
          inArray(feeInvoices.status, ["PENDING", "PARTIAL", "OVERDUE"]),
        ),
        columns: {
          id: true,
          invoiceNumber: true,
          studentId: true,
          balanceAmount: true,
          dueDate: true,
        },
      }),
      tx.query.students.findMany({
        where: and(eq(students.schoolId, school.id), eq(students.isActive, true)),
        columns: {
          id: true,
          admissionNumber: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
        },
      }),
    ]);

    const studentMap = new Map(
      studentRows.map((s) => [
        s.id,
        {
          admissionNumber: s.admissionNumber,
          name:
            `${safeDecrypt(s.firstNameEncrypted)} ${safeDecrypt(s.lastNameEncrypted)}`.trim() ||
            "Student",
        },
      ]),
    );
    const invoiceMap = new Map(invoices.map((i) => [i.id, i]));

    return {
      plans: plans.map((p) => {
        const st = studentMap.get(p.studentId);
        const inv = invoiceMap.get(p.invoiceId);
        return {
          id: p.id,
          studentId: p.studentId,
          studentName: st?.name || "Student",
          admissionNumber: st?.admissionNumber || "—",
          invoiceId: p.invoiceId,
          invoiceNumber: inv?.invoiceNumber || p.invoiceId.slice(0, 8),
          totalInstallments: p.totalInstallments,
          status: p.status,
          items: [...p.items]
            .sort((a, b) => a.sequenceNo - b.sequenceNo)
            .map((item) => ({
              id: item.id,
              installmentNo: item.sequenceNo,
              dueDate: item.dueDate,
              amountDue: item.amount,
              amountPaid: item.paidAmount,
              status: item.status,
            })),
        };
      }),
      openInvoices: invoices
        .filter((i) => Number(i.balanceAmount) > 0)
        .map((i) => {
          const st = studentMap.get(i.studentId);
          return {
            invoiceId: i.id,
            invoiceNumber: i.invoiceNumber,
            studentId: i.studentId,
            studentName: st?.name || "Student",
            admissionNumber: st?.admissionNumber || "—",
            balanceAmount: i.balanceAmount,
            dueDate: i.dueDate.toISOString().slice(0, 10),
          };
        }),
    };
  });

  return {
    userRole: ctx.role,
    canApprove: ctx.role === "PRINCIPAL" || ctx.role === "SUPER_ADMIN",
    ...data,
  };
}

export async function createInstallmentPlanForActor(input: CreateInstallmentPlanInput) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const parsed = createInstallmentPlanSchema.parse(input);
  const result = await createInstallmentPlan(school.id, parsed, {
    userId: ctx.userId,
    email: ctx.email || "staff@schoolmitra.internal",
    role: ctx.role,
  });
  return { success: true as const, ...result };
}

export async function decideInstallmentPlanForActor(input: {
  planId: string;
  decision: "APPROVE" | "REJECT";
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
  const school = await requireSchool(ctx);
  const parsed = decideInstallmentPlanSchema.parse(input);
  const result = await decideInstallmentPlan(
    school.id,
    parsed.planId,
    parsed.decision,
    {
      userId: ctx.userId,
      email: ctx.email || "principal@schoolmitra.internal",
      role: ctx.role,
    },
  );
  return { success: true as const, ...result };
}

export async function getFeesCarryForwardPageDataForActor(fromYearId?: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  const result = await withTenant(schoolId, async (tx) => {
    const years = await tx.query.academicYears.findMany({
      where: eq(academicYears.schoolId, schoolId),
      orderBy: [desc(academicYears.startDate)],
    });

    const requestedYear = fromYearId ? years.find((y) => y.id === fromYearId) : undefined;
    const defaultFromYear =
      requestedYear ||
      years.find((y) => !y.isActive) ||
      years.find((y) => y.isActive) ||
      years[0] ||
      null;

    if (!defaultFromYear) {
      return {
        allYears: years,
        selectedFromYear: null,
        studentsWithDues: [],
        formattedPastMigrations: [],
      };
    }

    const [classesRows, sectionsRows, invoicesRows, carriedMap, migrations] =
      await Promise.all([
        tx.query.classes.findMany({ where: eq(classes.schoolId, schoolId) }),
        tx.query.sections.findMany({ where: eq(sections.schoolId, schoolId) }),
        tx.query.feeInvoices.findMany({
          where: and(
            eq(feeInvoices.schoolId, schoolId),
            eq(feeInvoices.academicYearId, defaultFromYear.id),
            gt(feeInvoices.balanceAmount, "0"),
            isNull(feeInvoices.deletedAt),
          ),
          with: { student: true },
        }),
        getCarriedFromYearIdsByStudent(schoolId, tx),
        tx.query.feeCarryForwards.findMany({
          where: eq(feeCarryForwards.schoolId, schoolId),
          with: { student: true, fromAcademicYear: true, toAcademicYear: true },
          orderBy: [desc(feeCarryForwards.createdAt)],
          limit: 25,
        }),
      ]);

    const classMap = new Map(classesRows.map((c) => [c.id, c.displayName]));
    const sectionMap = new Map(sectionsRows.map((s) => [s.id, s.name]));
    const studentMap = new Map<
      string,
      {
        studentId: string;
        name: string;
        admissionNumber: string;
        className: string;
        sectionName: string | null;
        pendingDue: number;
      }
    >();

    for (const inv of invoicesRows) {
      if (!inv.student) continue;
      if (inv.status === "CANCELLED" || inv.status === "WAIVED") continue;
      if (carriedMap.get(inv.studentId)?.has(defaultFromYear.id)) continue;
      const bal = parseFloat(inv.balanceAmount || "0");
      if (bal <= 0) continue;
      const existing = studentMap.get(inv.studentId);
      if (existing) {
        existing.pendingDue += bal;
      } else {
        const sFirst = decryptData(inv.student.firstNameEncrypted) || "";
        const sLast = decryptData(inv.student.lastNameEncrypted) || "";
        studentMap.set(inv.studentId, {
          studentId: inv.studentId,
          name: `${sFirst} ${sLast}`.trim() || "Student",
          admissionNumber: inv.student.admissionNumber,
          className:
            (inv.student.currentClassId && classMap.get(inv.student.currentClassId)) || "N/A",
          sectionName: inv.student.currentSectionId
            ? sectionMap.get(inv.student.currentSectionId) ?? null
            : null,
          pendingDue: bal,
        });
      }
    }

    const studentsWithDues = Array.from(studentMap.values()).sort(
      (a, b) => b.pendingDue - a.pendingDue,
    );

    const formattedPastMigrations = migrations.map((m) => {
      const sFirst = m.student ? decryptData(m.student.firstNameEncrypted) || "" : "";
      const sLast = m.student ? decryptData(m.student.lastNameEncrypted) || "" : "";
      return {
        id: m.id,
        studentName: m.student ? `${sFirst} ${sLast}`.trim() || "Student" : "Unknown Student",
        fromYear: m.fromAcademicYear?.label || "Prior Year",
        toYear: m.toAcademicYear?.label || "Next Year",
        carriedAmount: m.carriedAmount,
        status: m.status,
        appliedAt: m.appliedAt,
      };
    });

    return {
      allYears: years,
      selectedFromYear: defaultFromYear,
      studentsWithDues,
      formattedPastMigrations,
    };
  });

  return {
    userRole: ctx.role,
    academicYears: result.allYears.map((y) => ({
      id: y.id,
      name: y.label,
      isActive: y.isActive,
    })),
    initialFromYearId: result.selectedFromYear?.id || null,
    studentsWithDues: result.studentsWithDues,
    previousMigrations: result.formattedPastMigrations,
  };
}

export async function processFeesCarryForwardForActor(payload: {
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

    const studentDuesPaiseMap = new Map<string, number>();
    for (const inv of pendingInvoices) {
      if (inv.status === "CANCELLED" || inv.status === "WAIVED") continue;
      const invPaise = toPaise(inv.balanceAmount);
      if (invPaise > 0) {
        studentDuesPaiseMap.set(
          inv.studentId,
          (studentDuesPaiseMap.get(inv.studentId) || 0) + invPaise,
        );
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

  if (createdInvoiceIds.length > 0) {
    await invalidateFinanceOnPayment(school.id, createdInvoiceIds);
  }

  return { success: true as const, processedCount };
}

export async function getAdminFeeQueriesForActor(
  filter: FeeQueryStatusFilter = "ALL",
) {
  const ctx = await requireAuth([
    "ACCOUNTANT",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "SUPER_ADMIN",
  ] as const);
  const school = await requireSchool(ctx);
  const now = new Date();

  return await withTenant(school.id, async (tx) => {
    const rows = await tx
      .select({ query: feeQueries, invoice: feeInvoices, student: students })
      .from(feeQueries)
      .innerJoin(feeInvoices, eq(feeQueries.invoiceId, feeInvoices.id))
      .innerJoin(students, eq(feeQueries.studentId, students.id))
      .where(eq(feeQueries.schoolId, school.id))
      .orderBy(desc(feeQueries.createdAt));

    const responderUserIds = Array.from(
      new Set(rows.map((r) => r.query.answeredByUserId).filter(Boolean) as string[]),
    );

    const responderUsers =
      responderUserIds.length > 0
        ? await tx.query.users.findMany({
            where: and(
              eq(users.schoolId, school.id),
              inArray(users.id, responderUserIds),
            ),
          })
        : [];

    const responderMap = new Map<string, string>();
    for (const u of responderUsers) {
      responderMap.set(u.id, u.email || "Accountant");
    }

    const items = rows.map(({ query, invoice, student }) => {
      let studentName = `Student ${student.admissionNumber}`;
      try {
        if (student.firstNameEncrypted) {
          const first = decryptData(student.firstNameEncrypted);
          const last = student.lastNameEncrypted
            ? decryptData(student.lastNameEncrypted)
            : "";
          studentName = `${first} ${last}`.trim();
        }
      } catch {}

      const createdMs = new Date(query.createdAt).getTime();
      const hoursElapsed = Math.floor((now.getTime() - createdMs) / 3600000);

      let slaStatus:
        | "WITHIN_SLA"
        | "APPROACHING_SLA"
        | "SLA_BREACHED"
        | "CRITICAL_7D" = "WITHIN_SLA";

      if (query.status === "OPEN") {
        if (hoursElapsed >= 120) slaStatus = "CRITICAL_7D";
        else if (hoursElapsed >= 48) slaStatus = "SLA_BREACHED";
        else if (hoursElapsed >= 24) slaStatus = "APPROACHING_SLA";
      }

      return {
        id: query.id,
        studentId: query.studentId,
        studentName,
        admissionNumber: student.admissionNumber,
        invoiceId: query.invoiceId,
        invoiceNumber: invoice.invoiceNumber || "Invoice",
        invoiceBalance: Number(invoice.balanceAmount || 0),
        category: query.category,
        message: query.message,
        status: query.status,
        createdAt: new Date(query.createdAt).toISOString(),
        hoursElapsed,
        slaStatus,
        answer: query.answer,
        answeredAt: query.answeredAt ? new Date(query.answeredAt).toISOString() : null,
        answeredByName: query.answeredByUserId
          ? responderMap.get(query.answeredByUserId) || "School Staff"
          : null,
        escalatedAt: query.escalatedAt ? new Date(query.escalatedAt).toISOString() : null,
      };
    });

    const filtered = items.filter((item) => {
      if (filter === "ALL") return true;
      if (filter === "SLA_BREACHED") return item.status === "OPEN" && item.hoursElapsed >= 48;
      return item.status === filter;
    });

    return {
      success: true as const,
      queries: filtered,
      counts: {
        all: items.length,
        open: items.filter((i) => i.status === "OPEN").length,
        slaBreached: items.filter((i) => i.status === "OPEN" && i.hoursElapsed >= 48).length,
        answered: items.filter((i) => i.status === "ANSWERED").length,
        resolved: items.filter((i) => i.status === "RESOLVED").length,
        escalated: items.filter((i) => i.status === "ESCALATED").length,
      },
    };
  });
}

export async function answerAdminFeeQueryForActor(input: {
  queryId: string;
  answer: string;
}) {
  const ctx = await requireAuth([
    "ACCOUNTANT",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "SUPER_ADMIN",
  ] as const);
  const school = await requireSchool(ctx);

  if (!input.queryId || !input.answer?.trim()) {
    return {
      success: false as const,
      error: "Query ID and answer response are required.",
    };
  }

  return await withTenant(school.id, async (tx) => {
    const query = await tx.query.feeQueries.findFirst({
      where: and(eq(feeQueries.id, input.queryId), eq(feeQueries.schoolId, school.id)),
    });

    if (!query) {
      return { success: false as const, error: "Fee query record not found." };
    }

    await tx
      .update(feeQueries)
      .set({
        status: "ANSWERED",
        answer: input.answer.trim(),
        answeredByUserId: ctx.userId,
        answeredAt: new Date(),
        updatedAt: new Date(),
      })
      .where(and(eq(feeQueries.id, input.queryId), eq(feeQueries.schoolId, school.id)));

    return {
      success: true as const,
      message: "Response successfully recorded and notified to parent.",
    };
  });
}

export async function escalateAdminFeeQueryForActor(input: {
  queryId: string;
  note?: string | undefined;
}) {
  const ctx = await requireAuth([
    "ACCOUNTANT",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "SUPER_ADMIN",
  ] as const);
  const school = await requireSchool(ctx);
  const now = new Date();

  return await withTenant(school.id, async (tx) => {
    const principalRoleUser = await tx
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(and(eq(userRoles.schoolId, school.id), eq(roles.name, "PRINCIPAL")))
      .limit(1);

    const principalUserId = principalRoleUser[0]?.userId || null;

    await tx
      .update(feeQueries)
      .set({
        status: "ESCALATED",
        escalatedAt: now,
        escalatedToUserId: principalUserId,
        updatedAt: now,
      })
      .where(and(eq(feeQueries.id, input.queryId), eq(feeQueries.schoolId, school.id)));

    return { success: true as const, message: "Fee query escalated to Principal." };
  });
}

// ─── Refunds ─────────────────────────────────────────────────────────────────

export async function getFeeRefundsPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  const [allRefunds, schoolBanks, approverUsers] = await withTenant(school.id, (tx) =>
    Promise.all([
      tx.query.feeRefunds.findMany({
        where: eq(feeRefunds.schoolId, school.id),
        with: { payment: { with: { student: true, invoice: true } } },
        orderBy: [desc(feeRefunds.createdAt)],
        limit: 150,
      }),
      tx.query.bankAccounts.findMany({
        where: eq(bankAccounts.schoolId, school.id),
        orderBy: [desc(bankAccounts.isActive), desc(bankAccounts.currentBalance)],
      }),
      tx.query.users.findMany({
        where: eq(users.schoolId, school.id),
        columns: { id: true, email: true },
      }),
    ]),
  );

  const approverMap = new Map(approverUsers.map((u) => [u.id, u.email]));

  return {
    userRole: ctx.role,
    refunds: allRefunds.map((r) => {
      const student = r.payment?.student;
      const studentName = student
        ? `${decryptData(student.firstNameEncrypted) || ""} ${decryptData(student.lastNameEncrypted) || ""}`.trim()
        : "Unknown Student";

      return {
        id: r.id,
        receiptNumber: r.payment?.receiptNumber || "N/A",
        invoiceNumber: r.payment?.invoice?.invoiceNumber || "N/A",
        studentName,
        admissionNumber: student?.admissionNumber || "N/A",
        className: "Enrolled",
        refundAmount: parseFloat(r.refundAmount || "0"),
        originalAmountPaid: parseFloat(r.payment?.amountPaid || "0"),
        reason: r.reason,
        status: r.status as any,
        approvedByName: r.approvedById ? approverMap.get(r.approvedById) : undefined,
        approvedAt: r.approvedAt ? new Date(r.approvedAt).toISOString() : undefined,
        processedAt: r.processedAt ? new Date(r.processedAt).toISOString() : undefined,
        createdAt: r.createdAt
          ? new Date(r.createdAt).toISOString()
          : new Date().toISOString(),
      };
    }),
    bankAccounts: schoolBanks
      .filter((b) => b.isActive)
      .map((b) => ({
        id: b.id,
        bankName: b.bankName,
        accountName: b.accountName,
        accountNumber: b.accountNumber,
        currentBalance: b.currentBalance,
      })),
  };
}

export async function searchPaidPaymentsForRefundForActor(query?: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);
  const cleanQuery = (query || "").trim().toLowerCase();

  const results = await withTenant(school.id, async (tx) => {
    const allClasses = await tx.query.classes.findMany({
      where: eq(classes.schoolId, school.id),
    });
    const classMap = new Map(allClasses.map((c) => [c.id, c.displayName]));

    const payments = await tx.query.feePayments.findMany({
      where: and(eq(feePayments.schoolId, school.id), eq(feePayments.isCancelled, false)),
      with: { student: true, invoice: true, refunds: true },
      orderBy: [desc(feePayments.paymentDate)],
      limit: 100,
    });

    return payments
      .map((p) => {
        const student = p.student;
        const studentName = student
          ? `${decryptData(student.firstNameEncrypted) || ""} ${decryptData(student.lastNameEncrypted) || ""}`.trim()
          : "Unknown Student";
        const admissionNumber = student?.admissionNumber || "";
        const activeRefunds = (p.refunds || []).filter((r) => r.status !== "REJECTED");
        const totalRefundedOrPending = activeRefunds.reduce(
          (acc, r) => acc + parseFloat(r.refundAmount || "0"),
          0,
        );
        const originalAmount = parseFloat(p.amountPaid || "0");
        const maxRefundable = Math.max(0, originalAmount - totalRefundedOrPending);

        return {
          paymentId: p.id,
          receiptNumber: p.receiptNumber,
          paymentDate: p.paymentDate
            ? new Date(p.paymentDate).toISOString()
            : new Date().toISOString(),
          paymentMethod: p.paymentMethod,
          amountPaid: originalAmount,
          maxRefundable,
          studentName,
          admissionNumber,
          className:
            (p.student?.currentClassId
              ? classMap.get(p.student.currentClassId)
              : null) || "Enrolled",
          invoiceNumber: p.invoice?.invoiceNumber || "N/A",
          feeHeadName:
            (p.invoice as { feeHead?: { name?: string }; term?: string } | null)?.feeHead
              ?.name ||
            (p.invoice as { term?: string } | null)?.term ||
            "Fee Invoice",
        };
      })
      .filter((item) => {
        if (!cleanQuery) return item.maxRefundable > 0;
        return (
          item.maxRefundable > 0 &&
          (item.receiptNumber.toLowerCase().includes(cleanQuery) ||
            item.studentName.toLowerCase().includes(cleanQuery) ||
            item.admissionNumber.toLowerCase().includes(cleanQuery) ||
            item.invoiceNumber.toLowerCase().includes(cleanQuery))
        );
      })
      .slice(0, 20);
  });

  return { success: true as const, results };
}

export async function requestFeeRefundForActor(payload: {
  feePaymentId: string;
  refundAmount: number;
  reason: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const { feePaymentId, refundAmount, reason } = payload;
  if (!feePaymentId || !refundAmount || refundAmount <= 0) {
    return {
      success: false as const,
      message: "Valid payment ID and positive refund amount are required",
    };
  }
  if (!reason || reason.trim().length < 5) {
    return {
      success: false as const,
      message: "A detailed reason for refund is required (min 5 chars)",
    };
  }

  const reqRes = await withTenant(school.id, async (tx) => {
    // Lock the payment row to prevent concurrent over-refund races (BUG-002)
    await tx.execute(
      sql`SELECT id FROM ${feePayments} WHERE id = ${feePaymentId}::uuid AND school_id = ${school.id}::uuid FOR UPDATE`,
    );

    const payment = await tx.query.feePayments.findFirst({
      where: and(eq(feePayments.id, feePaymentId), eq(feePayments.schoolId, school.id)),
      with: { refunds: true, invoice: true },
    });

    if (!payment) {
      return { success: false as const, message: "Payment record not found" };
    }
    if (payment.isCancelled || payment.status === "REVERSED") {
      return {
        success: false as const,
        message: "Cannot request a refund for a cancelled or reversed payment",
      };
    }

    const paidPaise = Math.round(Number(payment.amountPaid || "0") * 100);
    const activeRefunds = (payment.refunds || []).filter((r) => r.status !== "REJECTED");
    const alreadyRefundedPaise = activeRefunds.reduce(
      (acc, r) => acc + Math.round(Number(r.refundAmount || "0") * 100),
      0,
    );
    const requestedPaise = Math.round(refundAmount * 100);

    if (requestedPaise > paidPaise - alreadyRefundedPaise) {
      const remaining = ((paidPaise - alreadyRefundedPaise) / 100).toFixed(2);
      return {
        success: false as const,
        message: `Refund amount (₹${refundAmount}) exceeds maximum refundable amount (₹${remaining}) for Receipt #${payment.receiptNumber}`,
      };
    }

    const [inserted] = await tx
      .insert(feeRefunds)
      .values({
        schoolId: school.id,
        feePaymentId: payment.id,
        refundAmount: (requestedPaise / 100).toFixed(2),
        reason: reason.trim(),
        status: "PENDING",
      })
      .returning();

    if (!inserted) return { success: false as const, message: "Failed to create refund request" };

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "REQUEST_FEE_REFUND",
      entityType: "FEE_REFUND",
      entityId: inserted.id,
      performedById: ctx.userId,
      reason: `Refund requested for Receipt #${payment.receiptNumber}: ${reason.trim()}`,
      previousData: null,
      newData: {
        paymentId: payment.id,
        receiptNumber: payment.receiptNumber,
        invoiceId: payment.feeInvoiceId,
        refundAmount: (requestedPaise / 100).toFixed(2),
      },
    });

    return { success: true as const, inserted };
  });

  if (!reqRes.success) return reqRes;

  return {
    success: true as const,
    message: `Refund request for ₹${refundAmount.toFixed(2)} submitted successfully`,
  };
}

export async function approveFeeRefundForActor(refundId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const refund = await tx.query.feeRefunds.findFirst({
      where: and(eq(feeRefunds.id, refundId), eq(feeRefunds.schoolId, school.id)),
      with: { payment: true },
    });

    if (!refund) return { success: false as const, message: "Refund request not found" };
    if (refund.status !== "PENDING") {
      return {
        success: false as const,
        message: `Cannot approve refund in ${refund.status} status`,
      };
    }

    const requestLog = await tx.query.feeAuditLogs.findFirst({
      where: and(
        eq(feeAuditLogs.schoolId, school.id),
        eq(feeAuditLogs.entityType, "FEE_REFUND"),
        eq(feeAuditLogs.entityId, refund.id),
        eq(feeAuditLogs.action, "REQUEST_FEE_REFUND"),
      ),
      orderBy: [desc(feeAuditLogs.createdAt)],
    });
    if (requestLog?.performedById && requestLog.performedById === ctx.userId) {
      return {
        success: false as const,
        message:
          "Separation of duties: Refund requestor cannot approve their own refund request.",
      };
    }

    const now = new Date();
    await tx
      .update(feeRefunds)
      .set({
        status: "APPROVED",
        approvedById: ctx.userId,
        approvedAt: now,
        updatedAt: now,
      })
      .where(and(eq(feeRefunds.id, refund.id), eq(feeRefunds.schoolId, school.id)));

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "APPROVE_FEE_REFUND",
      entityType: "FEE_REFUND",
      entityId: refund.id,
      performedById: ctx.userId,
      reason: `Refund approved by ${ctx.role} for Receipt #${refund.payment?.receiptNumber || "N/A"}`,
      previousData: { status: refund.status },
      newData: { status: "APPROVED", refundAmount: refund.refundAmount },
    });

    return { success: true as const, message: "Refund request approved" };
  });
}

export async function rejectFeeRefundForActor(refundId: string, reason?: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const refund = await tx.query.feeRefunds.findFirst({
      where: and(eq(feeRefunds.id, refundId), eq(feeRefunds.schoolId, school.id)),
      with: { payment: true },
    });

    if (!refund) return { success: false as const, message: "Refund request not found" };
    if (refund.status !== "PENDING" && refund.status !== "APPROVED") {
      return {
        success: false as const,
        message: `Cannot reject refund in ${refund.status} status`,
      };
    }

    const requestLog = await tx.query.feeAuditLogs.findFirst({
      where: and(
        eq(feeAuditLogs.schoolId, school.id),
        eq(feeAuditLogs.entityType, "FEE_REFUND"),
        eq(feeAuditLogs.entityId, refund.id),
        eq(feeAuditLogs.action, "REQUEST_FEE_REFUND"),
      ),
      orderBy: [desc(feeAuditLogs.createdAt)],
    });
    if (requestLog?.performedById && requestLog.performedById === ctx.userId) {
      return {
        success: false as const,
        message:
          "Separation of duties: Refund requestor cannot reject their own refund request.",
      };
    }

    const now = new Date();
    await tx
      .update(feeRefunds)
      .set({ status: "REJECTED", updatedAt: now })
      .where(and(eq(feeRefunds.id, refund.id), eq(feeRefunds.schoolId, school.id)));

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "REJECT_FEE_REFUND",
      entityType: "FEE_REFUND",
      entityId: refund.id,
      performedById: ctx.userId,
      reason: `Refund rejected by ${ctx.role}: ${reason || "No reason specified"}`,
      previousData: { status: refund.status },
      newData: { status: "REJECTED" },
    });

    return { success: true as const, message: "Refund request rejected" };
  });
}

export async function processFeeRefundForActor(
  refundId: string,
  bankAccountId?: string,
) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const { refund, defaultBankId } = await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, new Date(), tx);

    const refundRow = await tx.query.feeRefunds.findFirst({
      where: and(eq(feeRefunds.id, refundId), eq(feeRefunds.schoolId, school.id)),
      with: {
        payment: {
          with: {
            invoice: { with: { feeStructure: { with: { feeHead: true } } } },
          },
        },
      },
    });

    let bankId: string | null = bankAccountId || null;
    if (!bankId) {
      const defaultBank = await tx.query.bankAccounts.findFirst({
        where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
      });
      if (defaultBank) bankId = defaultBank.id;
    }

    return { refund: refundRow, defaultBankId: bankId };
  });

  if (!refund) return { success: false as const, message: "Refund request not found" };
  if (refund.status !== "APPROVED") {
    return {
      success: false as const,
      message: "Only approved refunds can be processed and paid out",
    };
  }
  if (!refund.payment || !refund.payment.invoice) {
    return {
      success: false as const,
      message: "Linked payment or invoice not found",
    };
  }

  const refundAmountNum = parseFloat(refund.refundAmount || "0");
  const payment = refund.payment;
  const invoice = payment.invoice;
  const resolvedBankId = defaultBankId;

  const gatewayPaymentId =
    payment.paymentMethod === "ONLINE"
      ? extractRazorpayPaymentId(payment.transactionReference, payment.receiptGroupId)
      : null;

  let gatewayRefundId: string | null = null;
  if (gatewayPaymentId) {
    const existingGwPayment = await fetchGatewayPayment(gatewayPaymentId).catch(() => null);
    const refundPaise = Math.round(refundAmountNum * 100);
    const alreadyRefundedPaise = existingGwPayment?.amount_refunded ?? 0;
    const gwTotalPaise = existingGwPayment?.amount ?? refundPaise;

    if (
      existingGwPayment &&
      (existingGwPayment.refund_status === "full" ||
        alreadyRefundedPaise + refundPaise > gwTotalPaise)
    ) {
      gatewayRefundId = `already-refunded-${gatewayPaymentId}`;
    } else {
      const gwRefund = await refundGatewayPayment(gatewayPaymentId, refundPaise);
      gatewayRefundId = gwRefund.id;
    }
  }

  const casClaim = await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, new Date(), tx);
    const now = new Date();

    // Atomic CAS guard prevents concurrent double-reversal & duplicate voucher posting (BUG-001)
    const [claimed] = await tx
      .update(feeRefunds)
      .set({ status: "PROCESSED", processedAt: now, updatedAt: now })
      .where(
        and(
          eq(feeRefunds.id, refund.id),
          eq(feeRefunds.schoolId, school.id),
          eq(feeRefunds.status, "APPROVED"),
        ),
      )
      .returning({ id: feeRefunds.id });

    if (!claimed) {
      return { alreadyProcessed: true as const };
    }

    const currentPaid = parseFloat(invoice.paidAmount || "0");
    const currentBalance = parseFloat(invoice.balanceAmount || "0");
    const newPaid = Math.max(0, currentPaid - refundAmountNum);
    const newBalance = currentBalance + refundAmountNum;

    const isOverdue = invoice.dueDate && new Date(invoice.dueDate) < now;
    const newStatus = newBalance <= 0 ? "PAID" : isOverdue ? "OVERDUE" : "PARTIAL";

    await tx
      .update(feeInvoices)
      .set({
        paidAmount: newPaid.toFixed(2),
        balanceAmount: newBalance.toFixed(2),
        status: newStatus,
        updatedAt: now,
      })
      .where(and(eq(feeInvoices.id, invoice.id), eq(feeInvoices.schoolId, school.id)));

    if (resolvedBankId) {
      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} - ${refundAmountNum.toFixed(2)}`,
          updatedAt: now,
        })
        .where(and(eq(bankAccounts.id, resolvedBankId), eq(bankAccounts.schoolId, school.id)));
    }

    const isCautionDepositRefund = Boolean(
      (invoice as any).feeStructure?.feeHead?.isRefundable,
    );
    const debitAccountId = isCautionDepositRefund
      ? await getCautionDepositChartAccountId(school.id, tx)
      : await getStudentReceivableChartAccountId(school.id, tx);
    const creditAccountId = resolvedBankId
      ? await getBankAccountChartAccountId(school.id, resolvedBankId, tx)
      : await getCashMainChartAccountId(school.id, tx);

    const postedRefund = await postSystemVoucher({
      schoolId: school.id,
      voucherType: "PAYMENT",
      voucherDate: now,
      narration: `Fee Refund Payout for Receipt #${payment.receiptNumber} - ${refund.reason}`,
      partyType: "STUDENT",
      partyId: payment.studentId,
      sourceType: "REFUND",
      sourceId: refund.id,
      bankAccountId: resolvedBankId,
      actorUserId: ctx.userId,
      lines: [
        {
          accountId: debitAccountId,
          debitAmount: refundAmountNum.toFixed(2),
          particulars: isCautionDepositRefund
            ? `Caution Deposit Refund #${payment.receiptNumber}`
            : `Refund Receivable Restore #${payment.receiptNumber}`,
        },
        {
          accountId: creditAccountId,
          creditAmount: refundAmountNum.toFixed(2),
          particulars: `Refund Payout #${payment.receiptNumber}`,
        },
      ],
      tx,
    });

    if (gatewayPaymentId) {
      const gwLog = await tx.query.paymentGatewayLogs.findFirst({
        where: and(
          eq(paymentGatewayLogs.schoolId, school.id),
          eq(paymentGatewayLogs.gatewayPaymentId, gatewayPaymentId),
        ),
      });
      if (gwLog) {
        const meta = parseGatewayMetadata(gwLog.webhookPayload);
        const syncedIds = Array.isArray(meta.refundSyncedIds)
          ? [...meta.refundSyncedIds]
          : [];
        if (gatewayRefundId && !syncedIds.includes(gatewayRefundId)) {
          syncedIds.push(gatewayRefundId);
        }
        const logTotal = parseFloat(gwLog.amount || "0");
        const prevRefundedTotal =
          typeof meta.refundedAmountInr === "number" ? meta.refundedAmountInr : 0;
        const nextRefundedTotal = prevRefundedTotal + refundAmountNum;
        const nextGwStatus =
          nextRefundedTotal + 0.01 >= logTotal ? "REFUNDED" : gwLog.status;

        await tx
          .update(paymentGatewayLogs)
          .set({
            status: nextGwStatus,
            webhookPayload: JSON.stringify({
              ...meta,
              lastRefundId: gatewayRefundId,
              refundedAmountInr: nextRefundedTotal,
              refundSyncedIds: syncedIds.slice(-20),
            }),
            updatedAt: now,
          })
          .where(
            and(
              eq(paymentGatewayLogs.id, gwLog.id),
              eq(paymentGatewayLogs.schoolId, school.id),
            ),
          );
      }
    }

    await syncCarryForwardStatusForStudents(school.id, [payment.studentId], tx);

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "PROCESS_FEE_REFUND",
      entityType: "FEE_REFUND",
      entityId: refund.id,
      performedById: ctx.userId,
      reason: `Processed refund payout of ₹${refundAmountNum.toFixed(2)} for Receipt #${payment.receiptNumber} (${refund.reason})`,
      previousData: { status: "APPROVED" },
      newData: {
        feePaymentId: payment.id,
        receiptNumber: payment.receiptNumber,
        feeInvoiceId: invoice.id,
        reversalLedgerTx: postedRefund.voucher.voucherNumber,
        gatewayRefundId,
        bankAccountId: resolvedBankId,
        refundAmount: refundAmountNum.toFixed(2),
        status: "PROCESSED",
      },
    });

    return { alreadyProcessed: false as const };
  });

  if (casClaim?.alreadyProcessed) {
    return {
      success: false as const,
      message: "This refund has already been processed.",
    };
  }

  await invalidateFinanceOnPayment(school.id, invoice?.id ? [invoice.id] : undefined);

  return {
    success: true as const,
    message: gatewayRefundId
      ? `Refund of ₹${refundAmountNum.toFixed(2)} processed with Razorpay (${gatewayRefundId}) and ledger reversal.`
      : `Refund of ₹${refundAmountNum.toFixed(2)} processed successfully with ledger reversal.`,
  };
}

// ─── Online Gateway Queue & Reconciliation ───────────────────────────────────

export async function getOnlinePaymentsPageDataForActor() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  const { logs, reconciledLedgers, onlinePayments } = await withTenant(schoolId, async (tx) => {
    const [gatewayRows, ledgerRows, paymentRows] = await Promise.all([
      tx.query.paymentGatewayLogs.findMany({
        where: eq(paymentGatewayLogs.schoolId, schoolId),
        with: { invoice: true },
        orderBy: [desc(paymentGatewayLogs.createdAt)],
        limit: 200,
      }),
      tx.query.accountLedgerTransactions.findMany({
        where: eq(accountLedgerTransactions.schoolId, schoolId),
        columns: { sourceId: true },
      }),
      tx.query.feePayments.findMany({
        where: and(eq(feePayments.schoolId, schoolId), eq(feePayments.paymentMethod, "ONLINE")),
        columns: {
          id: true,
          transactionReference: true,
          receiptGroupId: true,
          receiptNumber: true,
        },
      }),
    ]);

    return {
      logs: gatewayRows,
      reconciledLedgers: ledgerRows,
      onlinePayments: paymentRows,
    };
  });

  const reconciledSourceIds = new Set(
    reconciledLedgers.map((r) => r.sourceId).filter(Boolean),
  );
  const paymentIdsByGatewayRef = new Map<string, string[]>();

  for (const pmt of onlinePayments) {
    const gwPaymentId = extractRazorpayPaymentId(
      pmt.transactionReference,
      pmt.receiptGroupId,
    );
    if (!gwPaymentId) continue;
    const list = paymentIdsByGatewayRef.get(gwPaymentId) || [];
    list.push(pmt.id);
    paymentIdsByGatewayRef.set(gwPaymentId, list);
  }

  const mappedLogs = logs.map((log) => {
    const meta = parseGatewayMetadata(log.webhookPayload);
    const matchedPaymentIds = log.gatewayPaymentId
      ? paymentIdsByGatewayRef.get(log.gatewayPaymentId) || []
      : [];
    const metaPaymentIds = Array.isArray(meta.paymentIds)
      ? meta.paymentIds.filter((id: unknown): id is string => typeof id === "string")
      : [];

    const isReconciled =
      reconciledSourceIds.has(log.id) ||
      matchedPaymentIds.some((pid) => reconciledSourceIds.has(pid)) ||
      metaPaymentIds.some((pid: string) => reconciledSourceIds.has(pid)) ||
      Boolean(meta.ledgerSynced);

    return {
      id: log.id,
      gateway: log.gateway,
      gatewayOrderId: log.gatewayOrderId || undefined,
      gatewayPaymentId: log.gatewayPaymentId || undefined,
      invoiceNumber: log.invoice?.invoiceNumber || undefined,
      voucherNumber:
        typeof meta.voucherNumber === "string" ? meta.voucherNumber : undefined,
      amount: parseFloat(log.amount || "0"),
      status: log.status,
      isReconciled,
      webhookPayload: log.webhookPayload || undefined,
      createdAt: log.createdAt
        ? new Date(log.createdAt).toISOString()
        : new Date().toISOString(),
    };
  });

  return { userRole: ctx.role, mappedLogs };
}

export async function syncGatewayOrderStatusForActor(logId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const log = await withTenant(school.id, (tx) =>
    tx.query.paymentGatewayLogs.findFirst({
      where: and(
        eq(paymentGatewayLogs.id, logId),
        eq(paymentGatewayLogs.schoolId, school.id),
      ),
    }),
  );

  if (!log) return { success: false as const, message: "Gateway log not found." };
  if (!log.gatewayOrderId) {
    return { success: false as const, message: "Order ID missing on gateway log." };
  }

  const gwPayments = await fetchGatewayOrderPayments(log.gatewayOrderId);
  if (!gwPayments || gwPayments.length === 0) {
    return {
      success: true as const,
      status: log.status,
      message: "No payment attempts recorded on Razorpay for this order yet.",
    };
  }

  const capturedOrAuthorized =
    gwPayments.find((p) => p.status === "captured") ||
    gwPayments.find((p) => p.status === "authorized");

  if (capturedOrAuthorized) {
    let payment = capturedOrAuthorized;
    if (payment.status === "authorized") {
      payment = await captureGatewayPayment(
        payment.id,
        payment.amount || Math.round(parseFloat(log.amount || "0") * 100),
        payment.currency || "INR",
      );
    }

    if (log.status === "PAID") {
      if (payment.refund_status === "full" || payment.status === "refunded") {
        const meta = parseGatewayMetadata(log.webhookPayload);
        await withTenant(school.id, (tx) =>
          tx
            .update(paymentGatewayLogs)
            .set({
              status: "REFUNDED",
              webhookPayload: JSON.stringify({ ...meta, lastEvent: "sync.refunded" }),
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(paymentGatewayLogs.id, log.id),
                eq(paymentGatewayLogs.schoolId, school.id),
              ),
            ),
        );
        return {
          success: true as const,
          status: "REFUNDED",
          message: "Gateway shows full refund processed; log updated.",
        };
      }
      return {
        success: true as const,
        status: "PAID",
        message: `Gateway payment #${payment.id} is already captured and synced.`,
      };
    }

    const settlement = await withTenant(school.id, (tx) =>
      settleOnlineGatewayOrder({
        tx,
        log,
        paymentId: payment.id,
        signature: null,
        feeAmountInr: typeof payment.fee === "number" ? payment.fee / 100 : undefined,
        webhookData: {
          id: payment.id,
          order_id: payment.order_id,
          amount: payment.amount,
          fee: payment.fee,
          tax: payment.tax,
          method: payment.method,
          currency: payment.currency,
          lastEvent: "sync.captured",
        },
        sourceChannel: "SYNC",
        actorUserId: ctx.userId,
        actorRole: ctx.role,
        methodLabel: payment.method || null,
      }),
    );

    if (settlement && !settlement.alreadyProcessed) {
      await finalizeOnlineSettlementPostCommit({
        schoolId: school.id,
        paymentIds: settlement.paymentIds,
        invoiceIds: settlement.invoiceIds,
      });
    }

    return {
      success: true as const,
      status: "PAID",
      message: `Synced payment #${payment.id}: invoices, receipt, voucher & ledger updated.`,
    };
  }

  const latestFailed = gwPayments.find((p) => p.status === "failed");
  if (latestFailed && log.status !== "PAID" && log.status !== "REFUNDED") {
    const meta = parseGatewayMetadata(log.webhookPayload);
    await withTenant(school.id, (tx) =>
      tx
        .update(paymentGatewayLogs)
        .set({
          status: "FAILED",
          gatewayPaymentId: latestFailed.id,
          webhookPayload: JSON.stringify({
            ...meta,
            lastEvent: "sync.failed",
            error_code: latestFailed.error_code ?? null,
            error_description: latestFailed.error_description ?? null,
            error_reason: latestFailed.error_reason ?? null,
          }),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(paymentGatewayLogs.id, log.id),
            eq(paymentGatewayLogs.schoolId, school.id),
          ),
        ),
    );
    return {
      success: true as const,
      status: "FAILED",
      message: `Synced failed gateway attempt (${latestFailed.error_description || latestFailed.error_reason || "Declined"}).`,
    };
  }

  return {
    success: true as const,
    status: log.status,
    message: "Checked gateway status; no status change required.",
  };
}

export async function reconcileOnlinePaymentForActor(logId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);

  const preLog = await withTenant(school.id, (tx) =>
    tx.query.paymentGatewayLogs.findFirst({
      where: and(
        eq(paymentGatewayLogs.id, logId),
        eq(paymentGatewayLogs.schoolId, school.id),
      ),
    }),
  );

  if (!preLog) return { success: false as const, message: "Gateway log not found" };
  if (preLog.status !== "PAID") {
    return {
      success: false as const,
      message: "Only successful payments can be reconciled",
    };
  }

  const totalAmount = parseFloat(preLog.amount);
  const feeAmount = parseFloat(preLog.feeAmount || "0");
  const netAmount = Math.max(0, totalAmount - feeAmount);
  const meta = parseGatewayMetadata(preLog.webhookPayload);

  let settledVoucherNumber: string | null = null;
  const invoiceIdsToInvalidate: string[] = preLog.feeInvoiceId ? [preLog.feeInvoiceId] : [];
  if (Array.isArray(meta.invoiceIds)) {
    for (const id of meta.invoiceIds) {
      if (typeof id === "string" && !invoiceIdsToInvalidate.includes(id)) {
        invoiceIdsToInvalidate.push(id);
      }
    }
  }

  await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, new Date(), tx);

    const [lockedLog] = await tx
      .select()
      .from(paymentGatewayLogs)
      .where(
        and(
          eq(paymentGatewayLogs.id, logId),
          eq(paymentGatewayLogs.schoolId, school.id),
          eq(paymentGatewayLogs.status, "PAID"),
        ),
      )
      .for("update");

    if (!lockedLog) {
      throw new Error("Gateway log is not in PAID status or not found.");
    }

    const candidateSourceIds: string[] = [lockedLog.id];
    if (Array.isArray(meta.paymentIds)) {
      for (const pid of meta.paymentIds) {
        if (typeof pid === "string") candidateSourceIds.push(pid);
      }
    }
    if (lockedLog.gatewayPaymentId) {
      const linkedPayments = await findExistingPaymentsForGatewayTx(
        school.id,
        lockedLog.gatewayPaymentId,
        tx,
      );
      for (const pmt of linkedPayments) {
        if (pmt?.id && !candidateSourceIds.includes(pmt.id)) {
          candidateSourceIds.push(pmt.id);
        }
      }
    }

    const existingInTx = await tx.query.accountLedgerTransactions.findFirst({
      where: and(
        eq(accountLedgerTransactions.schoolId, school.id),
        inArray(accountLedgerTransactions.sourceId, candidateSourceIds),
      ),
    });

    if (existingInTx || meta.ledgerSynced) {
      throw new Error("Transaction already reconciled in ledger");
    }

    const preferredBankId = typeof meta.bankAccountId === "string" ? meta.bankAccountId : null;
    const primaryBank =
      (preferredBankId
        ? await tx.query.bankAccounts.findFirst({
            where: and(
              eq(bankAccounts.id, preferredBankId),
              eq(bankAccounts.schoolId, school.id),
              eq(bankAccounts.isActive, true),
            ),
          })
        : null) ||
      (await tx.query.bankAccounts.findFirst({
        where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
      }));

    const primaryBankId = primaryBank ? primaryBank.id : null;
    if (primaryBankId) {
      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} + ${netAmount.toFixed(2)}`,
          updatedAt: new Date(),
        })
        .where(and(eq(bankAccounts.id, primaryBankId), eq(bankAccounts.schoolId, school.id)));
    }

    const bankChartAccountId = primaryBankId
      ? await getBankAccountChartAccountId(school.id, primaryBankId, tx)
      : await getCashMainChartAccountId(school.id, tx);
    const studentReceivableAccountId = await getStudentReceivableChartAccountId(
      school.id,
      tx,
    );

    const voucherLines: Array<{
      accountId: string;
      debitAmount?: string;
      creditAmount?: string;
      particulars: string;
    }> = [];

    if (feeAmount > 0 && netAmount > 0) {
      const gatewayFeesExpenseAccountId = await getGatewayFeesExpenseChartAccountId(
        school.id,
        tx,
      );
      voucherLines.push(
        {
          accountId: bankChartAccountId,
          debitAmount: netAmount.toFixed(2),
          particulars: `Online Gateway Net Settlement (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}`,
        },
        {
          accountId: gatewayFeesExpenseAccountId,
          debitAmount: feeAmount.toFixed(2),
          particulars: `Gateway Processing Fee (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}`,
        },
        {
          accountId: studentReceivableAccountId,
          creditAmount: totalAmount.toFixed(2),
          particulars: `Student Receivable Settlement`,
        },
      );
    } else {
      voucherLines.push(
        {
          accountId: bankChartAccountId,
          debitAmount: totalAmount.toFixed(2),
          particulars: `Online Gateway Settlement (${lockedLog.gateway}) - Payment ID: ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}`,
        },
        {
          accountId: studentReceivableAccountId,
          creditAmount: totalAmount.toFixed(2),
          particulars: `Student Receivable Settlement`,
        },
      );
    }

    let linkedStudentId: string | null = null;
    if (lockedLog.feeInvoiceId) {
      const inv = await tx.query.feeInvoices.findFirst({
        where: and(
          eq(feeInvoices.id, lockedLog.feeInvoiceId),
          eq(feeInvoices.schoolId, school.id),
        ),
      });
      linkedStudentId = inv?.studentId ?? null;
    }

    const voucherRes = await postSystemVoucher({
      schoolId: school.id,
      voucherType: "RECEIPT",
      voucherDate: new Date(),
      narration: `Manual Gateway Reconciliation (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}`,
      partyType: linkedStudentId ? "STUDENT" : null,
      partyId: linkedStudentId,
      sourceType: "FEE_PAYMENT",
      sourceId: lockedLog.id,
      bankAccountId: primaryBankId,
      actorUserId: ctx.userId,
      lines: voucherLines,
      tx,
    });

    settledVoucherNumber = voucherRes?.voucher?.voucherNumber ?? null;

    await tx
      .update(paymentGatewayLogs)
      .set({
        webhookPayload: JSON.stringify({
          ...meta,
          ledgerSynced: true,
          voucherId: voucherRes?.voucher?.id ?? null,
          voucherNumber: settledVoucherNumber,
          reconciledAt: new Date().toISOString(),
        }),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(paymentGatewayLogs.id, lockedLog.id),
          eq(paymentGatewayLogs.schoolId, school.id),
        ),
      );

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "RECONCILE_GATEWAY_PAYMENT",
      entityType: "PAYMENT_GATEWAY_LOG",
      entityId: lockedLog.id,
      newData: {
        voucherNumber: settledVoucherNumber,
        gateway: lockedLog.gateway,
        totalAmount: totalAmount.toFixed(2),
        netAmount: netAmount.toFixed(2),
        feeAmount: feeAmount.toFixed(2),
        bankAccountId: primaryBankId,
      },
      reason: `Settled online payment ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId} via voucher ${settledVoucherNumber || "N/A"}`,
      performedById: ctx.userId,
    });
  });

  await invalidateFinanceOnPayment(school.id, invoiceIdsToInvalidate);

  return {
    success: true as const,
    message: `Payment #${preLog.gatewayPaymentId || preLog.gatewayOrderId} reconciled to general ledger (${settledVoucherNumber || "Voucher Posted"}).`,
  };
}

export async function reverseOnlinePaymentForActor(logId: string, reason: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  if (!reason || reason.trim().length < 5) {
    return {
      success: false as const,
      message: "A detailed reason for reversal is required (min 5 characters).",
    };
  }

  const log = await withTenant(school.id, (tx) =>
    tx.query.paymentGatewayLogs.findFirst({
      where: and(
        eq(paymentGatewayLogs.id, logId),
        eq(paymentGatewayLogs.schoolId, school.id),
      ),
    }),
  );

  if (!log) return { success: false as const, message: "Gateway log not found." };
  if (log.status !== "PAID") {
    return {
      success: false as const,
      message: `Cannot reverse payment in ${log.status} status.`,
    };
  }

  const totalAmount = parseFloat(log.amount);
  const meta = parseGatewayMetadata(log.webhookPayload);
  const feeAmount =
    meta.voucherId && !meta.lastSettlementChannel ? parseFloat(log.feeAmount || "0") : 0;
  const netAmount = Math.max(0, totalAmount - feeAmount);

  let gatewayRefundId: string | null = null;
  if (log.gatewayPaymentId && log.gatewayPaymentId.startsWith("pay_")) {
    const gwPayment = await fetchGatewayPayment(log.gatewayPaymentId).catch(() => null);
    if (gwPayment?.refund_status === "full" || gwPayment?.status === "refunded") {
      gatewayRefundId = meta.lastRefundId || "already-refunded-on-gateway";
    } else {
      const gwRefund = await refundGatewayPayment(
        log.gatewayPaymentId,
        Math.round(totalAmount * 100),
      );
      gatewayRefundId = gwRefund.id;
    }
  }

  const invoiceIdsToInvalidate: string[] = [];

  await withTenant(school.id, async (tx) => {
    await assertAcademicYearNotLocked(school.id, new Date(), tx);

    const [lockedLog] = await tx
      .select()
      .from(paymentGatewayLogs)
      .where(
        and(
          eq(paymentGatewayLogs.id, logId),
          eq(paymentGatewayLogs.schoolId, school.id),
          eq(paymentGatewayLogs.status, "PAID"),
        ),
      )
      .for("update");

    if (!lockedLog) {
      throw new Error("Gateway log is not in PAID status or not found.");
    }

    const linkedPayments = lockedLog.gatewayPaymentId
      ? await findExistingPaymentsForGatewayTx(school.id, lockedLog.gatewayPaymentId, tx)
      : [];

    const candidateSourceIds = Array.from(
      new Set([
        lockedLog.id,
        ...linkedPayments.map((p: any) => p.id).filter(Boolean),
        ...(Array.isArray(meta.paymentIds) ? meta.paymentIds : []),
      ]),
    );

    const existingTx = await tx.query.accountLedgerTransactions.findMany({
      where: and(
        eq(accountLedgerTransactions.schoolId, school.id),
        inArray(accountLedgerTransactions.sourceId, candidateSourceIds),
      ),
    });

    if (!existingTx || existingTx.length === 0) {
      throw new Error("No reconciled ledger entries found for this payment.");
    }

    const bankAccountId: string | null = existingTx[0]?.bankAccountId || null;

    if (bankAccountId) {
      await tx
        .update(bankAccounts)
        .set({
          currentBalance: sql`${bankAccounts.currentBalance} - ${netAmount.toFixed(2)}`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(bankAccounts.id, bankAccountId),
            eq(bankAccounts.schoolId, school.id),
          ),
        );
    }

    if (linkedPayments.length > 0) {
      for (const pmt of linkedPayments) {
        const pmtAmt = parseFloat(pmt.amountPaid || "0");
        if (pmt.feeInvoiceId) {
          invoiceIdsToInvalidate.push(pmt.feeInvoiceId);
          const invoice = await tx.query.feeInvoices.findFirst({
            where: and(
              eq(feeInvoices.id, pmt.feeInvoiceId),
              eq(feeInvoices.schoolId, school.id),
            ),
          });
          if (invoice) {
            const revertedPaid = Math.max(0, parseFloat(invoice.paidAmount) - pmtAmt);
            const revertedBalance = Math.min(
              parseFloat(invoice.netAmount),
              parseFloat(invoice.balanceAmount) + pmtAmt,
            );
            await tx
              .update(feeInvoices)
              .set({
                paidAmount: revertedPaid.toFixed(2),
                balanceAmount: revertedBalance.toFixed(2),
                status: revertedBalance >= parseFloat(invoice.netAmount) ? "PENDING" : "PARTIAL",
                updatedAt: new Date(),
              })
              .where(and(eq(feeInvoices.id, invoice.id), eq(feeInvoices.schoolId, school.id)));
          }
        }

        await tx
          .update(feePayments)
          .set({
            status: "REVERSED",
            isCancelled: true,
            cancelledAt: new Date(),
            cancelledById: ctx.userId,
            cancellationReason: reason.trim(),
            updatedAt: new Date(),
          })
          .where(and(eq(feePayments.id, pmt.id), eq(feePayments.schoolId, school.id)));
      }
    } else if (lockedLog.feeInvoiceId) {
      invoiceIdsToInvalidate.push(lockedLog.feeInvoiceId);
      const invoice = await tx.query.feeInvoices.findFirst({
        where: and(
          eq(feeInvoices.id, lockedLog.feeInvoiceId),
          eq(feeInvoices.schoolId, school.id),
        ),
      });
      if (invoice) {
        const revertedPaid = Math.max(0, parseFloat(invoice.paidAmount) - totalAmount);
        const revertedBalance = Math.min(
          parseFloat(invoice.netAmount),
          parseFloat(invoice.balanceAmount) + totalAmount,
        );
        await tx
          .update(feeInvoices)
          .set({
            paidAmount: revertedPaid.toFixed(2),
            balanceAmount: revertedBalance.toFixed(2),
            status: revertedBalance >= parseFloat(invoice.netAmount) ? "PENDING" : "PARTIAL",
            updatedAt: new Date(),
          })
          .where(and(eq(feeInvoices.id, invoice.id), eq(feeInvoices.schoolId, school.id)));
      }
    }

    const bankChartAccountId = bankAccountId
      ? await getBankAccountChartAccountId(school.id, bankAccountId, tx)
      : await getCashMainChartAccountId(school.id, tx);
    const studentReceivableAccountId = await getStudentReceivableChartAccountId(
      school.id,
      tx,
    );

    const reversalLines: Array<{
      accountId: string;
      debitAmount?: string;
      creditAmount?: string;
      particulars: string;
    }> = [];

    if (feeAmount > 0 && netAmount > 0) {
      const gatewayFeesExpenseAccountId = await getGatewayFeesExpenseChartAccountId(
        school.id,
        tx,
      );
      reversalLines.push(
        {
          accountId: studentReceivableAccountId,
          debitAmount: totalAmount.toFixed(2),
          particulars: `Reversal Receivable Restore (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId}`,
        },
        {
          accountId: bankChartAccountId,
          creditAmount: netAmount.toFixed(2),
          particulars: `Reversal of Gateway Net Settlement (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId}`,
        },
        {
          accountId: gatewayFeesExpenseAccountId,
          creditAmount: feeAmount.toFixed(2),
          particulars: `Reversal of Gateway Processing Fee (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId}`,
        },
      );
    } else {
      reversalLines.push(
        {
          accountId: studentReceivableAccountId,
          debitAmount: totalAmount.toFixed(2),
          particulars: `Reversal Receivable Restore (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId}`,
        },
        {
          accountId: bankChartAccountId,
          creditAmount: totalAmount.toFixed(2),
          particulars: `Reversal of Gateway Settlement (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId}`,
        },
      );
    }

    const revVoucher = await postSystemVoucher({
      schoolId: school.id,
      voucherType: "PAYMENT",
      voucherDate: new Date(),
      narration: `Reversal of Online Gateway Settlement (${lockedLog.gateway}) - Txn: ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}. Reason: ${reason.trim()}`,
      partyType: linkedPayments[0]?.studentId ? "STUDENT" : null,
      partyId: linkedPayments[0]?.studentId ?? null,
      sourceType: "ADJUSTMENT",
      sourceId: lockedLog.id,
      bankAccountId,
      actorUserId: ctx.userId,
      lines: reversalLines,
      tx,
    });

    const refundIds = Array.isArray(meta.refundSyncedIds) ? [...meta.refundSyncedIds] : [];
    if (gatewayRefundId && !refundIds.includes(gatewayRefundId)) {
      refundIds.push(gatewayRefundId);
    }

    await tx
      .update(paymentGatewayLogs)
      .set({
        status: "REFUNDED",
        webhookPayload: JSON.stringify({
          ...meta,
          lastEvent: "reversed",
          lastRefundId: gatewayRefundId,
          reversalVoucherNumber: revVoucher?.voucher?.voucherNumber ?? null,
          refundSyncedIds: refundIds,
        }),
        updatedAt: new Date(),
      })
      .where(
        and(eq(paymentGatewayLogs.id, lockedLog.id), eq(paymentGatewayLogs.schoolId, school.id)),
      );

    await logFeeAuditEvent(tx, {
      schoolId: school.id,
      action: "REVERSE_GATEWAY_PAYMENT",
      entityType: "PAYMENT_GATEWAY_LOG",
      entityId: lockedLog.id,
      previousData: { status: lockedLog.status },
      newData: {
        status: "REFUNDED",
        revVoucherNumber: revVoucher?.voucher?.voucherNumber ?? null,
        gatewayRefundId,
        reason: reason.trim(),
      },
      reason: `Reversed online payment ${lockedLog.gatewayPaymentId || lockedLog.gatewayOrderId}: ${reason.trim()}`,
      performedById: ctx.userId,
    });
  });

  await invalidateFinanceOnPayment(school.id, invoiceIdsToInvalidate);

  return {
    success: true as const,
    message: gatewayRefundId
      ? `Payment #${log.gatewayPaymentId} reversed & refunded via Razorpay (${gatewayRefundId}).`
      : `Payment #${log.gatewayPaymentId || log.gatewayOrderId} successfully reversed in ERP ledger.`,
  };
}
