import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { withTenant } from "@schoolmitra/database";
import {
  academicYears,
  accountLedgerTransactions,
  auditLogs,
  bankAccounts,
  chartOfAccounts,
  expenseHeads,
  expenseVouchers,
  fiscalPeriods,
  incomeHeads,
  incomeVouchers,
  vouchers,
} from "@schoolmitra/database/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { decryptData } from "@/lib/encryption";
import { getCachedSchool } from "@/lib/schoolCache";
import { getCachedFinanceData, setCachedFinanceData } from "@/lib/financeCache";
import { getDayBook } from "@/lib/dayBookService";
import { getAccountLedgerStatement } from "@/lib/ledgerStatementService";
import { getChartOfAccountsTree } from "@/lib/chartOfAccountsEngine";
import { getSchoolAccountingSettings } from "@/lib/erpAccountingPostingService";
import {
  listAccountingVendors,
  listCostCentres,
  listBudgetsWithVariance,
} from "@/lib/tallyMastersService";
import {
  listChequeInstruments,
  getPettyCashDashboardData,
} from "@/lib/chequeAndPettyCashService";
import { getSubLedgerReport } from "@/lib/subLedgerService";
import { getBrsReport } from "@/lib/bankReconciliationService";
import { previewYearEndClosing } from "@/lib/yearEndClosingService";
import {
  generateTrialBalanceReport,
  generateIncomeExpenditureReport,
  generateBalanceSheetReport,
  generateReceiptsAndPaymentsReport,
  generateConcessionSummaryReport,
  generateGstSummaryReport,
  generateTdsPayableReport,
  generateCashFlowReport,
  generateBudgetVsActualReport,
} from "@/lib/financialReportsEngine";

const STAFF_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "ACCOUNTANT",
] as const;

const APPROVER_ROLES = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const;
const CLOSING_ROLES = ["SUPER_ADMIN", "PRINCIPAL"] as const;

async function requireAccountingAccess(
  routePath: string,
  allowedRoles: readonly string[] = STAFF_ROLES,
) {
  const ctx = await requireAuth(allowedRoles as any);
  const access = assertRouteAccess(ctx.role, routePath, {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    throw new Error(`FORBIDDEN: Access denied to ${routePath}`);
  }
  const school = await requireSchool(ctx);
  return { ctx, school };
}

export async function loadVouchersPageDataForActor(routePath: string) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const [data, vendorRows, costCentreRows] = await Promise.all([
    withTenant(school.id, async (tx) => {
      const vRows = await tx.query.vouchers.findMany({
        where: eq(vouchers.schoolId, school.id),
        with: { lines: true },
        orderBy: [desc(vouchers.voucherDate), desc(vouchers.createdAt)],
        limit: 100,
      });
      const coaRows = await tx.query.chartOfAccounts.findMany({
        where: and(
          eq(chartOfAccounts.schoolId, school.id),
          eq(chartOfAccounts.isActive, true),
        ),
        columns: {
          id: true,
          code: true,
          name: true,
          type: true,
          subGroup: true,
          tdsSection: true,
          gstRate: true,
        },
      });
      const bankRows = await tx.query.bankAccounts.findMany({
        where: and(
          eq(bankAccounts.schoolId, school.id),
          eq(bankAccounts.isActive, true),
        ),
        columns: {
          id: true,
          bankName: true,
          accountName: true,
          accountNumber: true,
        },
      });
      return { vRows, coaRows, bankRows };
    }),
    listAccountingVendors(school.id).catch(() => []),
    listCostCentres(school.id).catch(() => []),
  ]);

  const coaMap = new Map(data.coaRows.map((a) => [a.id, a]));
  const ccMap = new Map(costCentreRows.map((c) => [c.id, `${c.code} — ${c.name}`]));
  const vendorMap = new Map(vendorRows.map((v) => [v.id, `${v.name} (${v.vendorCode})`]));

  return {
    userRole: ctx.role,
    schoolName: school.name,
    vouchers: data.vRows.map((v) => ({
      id: v.id,
      voucherNumber: v.voucherNumber,
      voucherType: v.voucherType,
      voucherDate: v.voucherDate,
      narration: v.narration,
      amount: v.amount,
      status: v.status,
      sourceType: v.sourceType,
      rejectionReason: v.rejectionReason,
      partyType: v.partyType,
      partyId: v.partyId,
      partyLabel:
        v.partyType === "VENDOR" && v.partyId ? vendorMap.get(v.partyId) || "Vendor" : null,
      bankAccountId: v.bankAccountId,
      costCentreId: v.costCentreId,
      costCentreLabel: v.costCentreId ? ccMap.get(v.costCentreId) || null : null,
      billReference: v.billReference,
      isPostDated: Boolean(v.isPostDated),
      pdcDate: v.pdcDate,
      instrumentNumber: v.instrumentNumber,
      instrumentDate: v.instrumentDate,
      lines: (v.lines || []).map((l) => {
        const acc = coaMap.get(l.accountId);
        return {
          id: l.id,
          accountId: l.accountId,
          accountCode: acc?.code || "",
          accountName: acc?.name || l.accountId,
          debitAmount: l.debitAmount,
          creditAmount: l.creditAmount,
          costCentreId: l.costCentreId,
          costCentreLabel: l.costCentreId ? ccMap.get(l.costCentreId) || null : null,
        };
      }),
    })),
    accounts: data.coaRows,
    vendors: vendorRows.filter((v) => v.isActive),
    costCentres: costCentreRows.filter((c) => c.isActive),
    bankAccounts: data.bankRows,
    canCancel: APPROVER_ROLES.includes(ctx.role as any),
    canApprove: APPROVER_ROLES.includes(ctx.role as any),
  };
}

export async function loadApprovalsPageDataForActor(routePath: string) {
  const { school } = await requireAccountingAccess(routePath, APPROVER_ROLES);
  return await withTenant(school.id, async (tx) => {
    const pending = await tx.query.vouchers.findMany({
      where: and(
        eq(vouchers.schoolId, school.id),
        eq(vouchers.status, "PENDING_APPROVAL"),
      ),
      with: { lines: true },
      orderBy: [desc(vouchers.createdAt)],
    });
    const coaRows = await tx.query.chartOfAccounts.findMany({
      where: eq(chartOfAccounts.schoolId, school.id),
      columns: { id: true, code: true, name: true },
    });
    const accMap = new Map(coaRows.map((c) => [c.id, `${c.code} — ${c.name}`]));
    return pending.map((v) => ({
      id: v.id,
      voucherNumber: v.voucherNumber,
      voucherType: v.voucherType,
      voucherDate: v.voucherDate,
      narration: v.narration,
      amount: v.amount,
      lines: v.lines.map((l) => ({
        id: l.id,
        accountLabel: accMap.get(l.accountId) || l.accountId,
        debitAmount: l.debitAmount,
        creditAmount: l.creditAmount,
      })),
    }));
  });
}

export async function loadDayBookPageDataForActor(
  routePath: string,
  startDate?: string,
  endDate?: string,
) {
  const { school } = await requireAccountingAccess(routePath);
  const s = startDate || "2026-04-01";
  const e = endDate || new Date().toISOString().slice(0, 10);
  const res = await getDayBook(school.id, { startDate: s, endDate: e });
  return { startDate: s, endDate: e, ...res };
}

export async function loadCoaDirectoryPageDataForActor(routePath: string) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const [accounts, accountingSettings, vendors, costCentres] = await Promise.all([
    getChartOfAccountsTree(school.id),
    getSchoolAccountingSettings(school.id),
    listAccountingVendors(school.id),
    listCostCentres(school.id),
  ]);
  return {
    accounts,
    accountingSettings,
    vendors,
    costCentres,
    userRole: ctx.role,
    canEdit: ctx.role === "SUPER_ADMIN" || ctx.role === "SCHOOL_ADMIN",
    canCreate: ctx.role !== "PRINCIPAL",
  };
}

export async function loadVendorsPageDataForActor(routePath: string) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const vendors = await listAccountingVendors(school.id);
  return {
    vendors,
    userRole: ctx.role,
    canMutate: ctx.role !== "PRINCIPAL",
  };
}

export async function loadCostCentresPageDataForActor(routePath: string) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const costCentres = await listCostCentres(school.id);
  return {
    costCentres,
    userRole: ctx.role,
    canMutate: ctx.role !== "PRINCIPAL",
  };
}

export async function loadBudgetsPageDataForActor(routePath: string, ayId?: string) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const budgetData = await listBudgetsWithVariance(school.id, ayId);
  return {
    ...budgetData,
    userRole: ctx.role,
    canMutate: ctx.role === "SUPER_ADMIN" || ctx.role === "SCHOOL_ADMIN",
  };
}

export async function loadLedgerPageDataForActor(
  routePath: string,
  accountId: string,
  startDate?: string,
  endDate?: string,
) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const now = new Date();
  const fyStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const s = startDate || `${fyStartYear}-04-01`;
  const e = endDate || now.toISOString().slice(0, 10);
  const statement = await getAccountLedgerStatement(school.id, accountId, s, e);
  return {
    ...statement,
    userRole: ctx.role,
  };
}

export async function loadSubLedgersPageDataForActor(routePath: string) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const report = await getSubLedgerReport(school.id);
  return {
    ...report,
    userRole: ctx.role,
  };
}

export async function loadBrsPageDataForActor(routePath: string, bankAccountId?: string) {
  const { ctx, school } = await requireAccountingAccess(routePath, [
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ]);
  const banks = await withTenant(school.id, (tx) =>
    tx.query.bankAccounts.findMany({
      where: and(eq(bankAccounts.schoolId, school.id), eq(bankAccounts.isActive, true)),
      columns: { id: true, bankName: true, accountName: true, accountNumber: true },
    }),
  );
  const selectedBankId = bankAccountId || banks[0]?.id || "";
  const report = selectedBankId ? await getBrsReport(school.id, selectedBankId) : null;

  return {
    userRole: ctx.role,
    banks,
    selectedBankId,
    statementBalance: report?.statementBalance || "0.00",
    reconciledTotal: report?.reconciledTotal || "0.00",
    unmatchedStatement: (report?.unmatchedStatementItems || []).map((s) => ({
      id: s.id,
      statementDate: s.statementDate,
      reference: s.reference,
      description: s.description,
      amount: s.amount,
      direction: s.direction,
      ledgerTransactionId: s.ledgerTransactionId,
    })),
    unreconciledLedger: (report?.unreconciledLedgerItems || []).map((l) => ({
      id: l.id,
      transactionNumber: l.transactionNumber,
      transactionDate: l.transactionDate.toISOString().slice(0, 10),
      transactionType: l.transactionType,
      amount: l.amount,
      description: l.description,
    })),
    candidateIdsByStatementItem: report?.candidateIdsByStatementItem || {},
    contraAccounts: report?.contraAccounts || [],
  };
}

export async function loadReportsPageDataForActor(
  routePath: string,
  startDate?: string,
  endDate?: string,
) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const s = startDate || "2026-04-01";
  const e = endDate || new Date().toISOString().slice(0, 10);

  const ay = await withTenant(school.id, (tx) =>
    tx.query.academicYears.findFirst({
      where: and(eq(academicYears.schoolId, school.id), eq(academicYears.isActive, true)),
      columns: { id: true },
    }),
  );

  const [tb, ie, bs] = await Promise.all([
    generateTrialBalanceReport(school.id, { startDate: s, endDate: e }),
    generateIncomeExpenditureReport(school.id, { startDate: s, endDate: e }),
    generateBalanceSheetReport(school.id, { asOfDate: e }),
  ]);
  const [rp, cs, gst] = await Promise.all([
    generateReceiptsAndPaymentsReport(school.id, { startDate: s, endDate: e }),
    generateConcessionSummaryReport(school.id, ay?.id || null).catch(() => null),
    generateGstSummaryReport(school.id, { startDate: s, endDate: e }),
  ]);
  const [tds, cf, bv] = await Promise.all([
    generateTdsPayableReport(school.id, { startDate: s, endDate: e }),
    generateCashFlowReport(school.id, { startDate: s, endDate: e }),
    ay
      ? generateBudgetVsActualReport(school.id, ay.id)
      : Promise.resolve({ totalBudget: "0.00", totalActual: "0.00", totalVariance: "0.00" }),
  ]);

  return {
    userRole: ctx.role,
    schoolName: school.name,
    startDate: s,
    endDate: e,
    trialBalance: tb,
    incomeExp: ie,
    balanceSheet: bs,
    receiptsPayments: rp,
    concessions: cs,
    gst,
    tds,
    cashFlow: cf,
    budgetVariance: bv,
  };
}

export async function loadReceiptsPaymentsPageDataForActor(
  routePath: string,
  startDate?: string,
  endDate?: string,
) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const s = startDate || "2026-04-01";
  const e = endDate || new Date().toISOString().slice(0, 10);
  const report = await generateReceiptsAndPaymentsReport(school.id, {
    startDate: s,
    endDate: e,
  });
  return {
    userRole: ctx.role,
    schoolName: school.name,
    report,
  };
}

export async function loadYearEndClosingPageDataForActor(routePath: string) {
  const { ctx, school } = await requireAccountingAccess(routePath, [
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  const openPeriod = await withTenant(school.id, (tx) =>
    tx.query.fiscalPeriods.findFirst({
      where: and(
        eq(fiscalPeriods.schoolId, school.id),
        eq(fiscalPeriods.status, "OPEN"),
      ),
    }),
  );
  const preview = openPeriod
    ? await previewYearEndClosing(school.id, openPeriod.id)
    : null;
  return {
    preview,
    canClose: CLOSING_ROLES.includes(ctx.role as any),
  };
}

export async function loadVoucherAuditPageDataForActor(routePath: string) {
  const { school } = await requireAccountingAccess(routePath);
  const logs = await withTenant(school.id, (tx) =>
    tx.query.auditLogs.findMany({
      where: and(
        eq(auditLogs.schoolId, school.id),
        inArray(auditLogs.tableName, [
          "vouchers",
          "fiscal_periods",
          "bank_reconciliation_items",
        ]),
      ),
      orderBy: [desc(auditLogs.createdAt)],
      limit: 100,
    }),
  );

  return logs.map((l) => ({
    id: l.id,
    createdAt: l.createdAt.toISOString(),
    userEmail: l.userEmail,
    userRole: l.userRole,
    purposeId: l.purposeId,
    recordId: l.recordId,
    metadata: l.metadata,
  }));
}

export async function loadChequesPageDataForActor(routePath: string) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const data = await listChequeInstruments(school.id);
  return {
    ...data,
    userRole: ctx.role,
    canMutate: ctx.role !== "PRINCIPAL",
  };
}

export async function loadPettyCashPageDataForActor(routePath: string) {
  const { ctx, school } = await requireAccountingAccess(routePath);
  const data = await getPettyCashDashboardData(school.id);
  return {
    ...data,
    userRole: ctx.role,
    canMutate: ctx.role !== "PRINCIPAL",
    canConfigureFloat: ["SUPER_ADMIN", "SCHOOL_ADMIN"].includes(ctx.role),
  };
}

// ─── Dashboards, Reports & /school/accounts/* Page Loaders ───────────────────

export async function getAccountsDashboardPageDataForActor() {
  const ctx = await requireAuth(STAFF_ROLES);
  const school = await requireSchool(ctx);
  const schoolId = school.id;

  const cachedSummary = await getCachedFinanceData<any>(
    schoolId,
    "accounts_dashboard_summary",
  );

  if (cachedSummary) {
    const [activeSchool, pendingExpensesRaw, ledgerEntries] = await withTenant(
      schoolId,
      (tx) =>
        Promise.all([
          getCachedSchool(schoolId),
          tx.query.expenseVouchers.findMany({
            where: and(
              eq(expenseVouchers.schoolId, schoolId),
              eq(expenseVouchers.status, "PENDING"),
            ),
            with: { expenseHead: true },
            orderBy: [desc(expenseVouchers.entryDate)],
            limit: 25,
          }),
          tx.query.accountLedgerTransactions.findMany({
            where: eq(accountLedgerTransactions.schoolId, schoolId),
            with: { bankAccount: true, createdBy: true },
            orderBy: [desc(accountLedgerTransactions.transactionDate)],
            limit: 50,
          }),
        ]),
    );

    if (!activeSchool) return null;

    const pendingExpensesTotal = pendingExpensesRaw.reduce(
      (sum, v) => sum + parseFloat(v.amount || "0"),
      0,
    );

    return {
      userRole: ctx.role,
      activeSchool: { id: activeSchool.id, name: activeSchool.name },
      summary: cachedSummary,
      pendingExpenses: pendingExpensesRaw.map((v) => ({
        id: v.id,
        voucherNumber: v.voucherNumber,
        expenseHeadName: v.expenseHead?.name || "Operational Expense",
        vendorName: v.vendorName || undefined,
        amount: parseFloat(v.amount || "0"),
        paymentMode: v.paymentMode,
        entryDate: v.entryDate
          ? new Date(v.entryDate).toISOString()
          : new Date().toISOString(),
        remarks: v.remarks || undefined,
      })),
      pendingExpensesTotal,
      pendingExpensesCount: pendingExpensesRaw.length,
      mappedLedger: ledgerEntries.map((e) => ({
        id: e.id,
        transactionNumber: e.transactionNumber,
        transactionType: e.transactionType,
        sourceType: e.sourceType,
        amount: parseFloat(e.amount || "0"),
        balanceAfter: e.balanceAfter || undefined,
        description: e.description || undefined,
        transactionDate: e.transactionDate
          ? new Date(e.transactionDate).toISOString()
          : new Date().toISOString(),
        bankName: e.bankAccount?.bankName || undefined,
      })),
    };
  }

  const [activeSchool, banks, totalsResult, pendingExpensesRaw, ledgerEntries] =
    await withTenant(schoolId, (tx) =>
      Promise.all([
        getCachedSchool(schoolId),
        tx.query.bankAccounts.findMany({
          where: eq(bankAccounts.schoolId, schoolId),
          orderBy: [desc(bankAccounts.createdAt)],
        }),
        tx.execute(sql`
          SELECT
            (SELECT COALESCE(SUM(CAST(amount AS numeric)), 0) FROM income_vouchers WHERE school_id = ${schoolId}) AS total_incomes,
            (SELECT COALESCE(SUM(CAST(amount AS numeric)), 0) FROM expense_vouchers WHERE school_id = ${schoolId} AND status = 'APPROVED') AS total_approved_expenses,
            (SELECT COALESCE(SUM(CAST(amount_paid AS numeric)), 0) FROM fee_payments WHERE school_id = ${schoolId} AND is_cancelled = false AND status != 'REVERSED') AS total_fees
        `),
        tx.query.expenseVouchers.findMany({
          where: and(
            eq(expenseVouchers.schoolId, schoolId),
            eq(expenseVouchers.status, "PENDING"),
          ),
          with: { expenseHead: true },
          orderBy: [desc(expenseVouchers.entryDate)],
          limit: 25,
        }),
        tx.query.accountLedgerTransactions.findMany({
          where: eq(accountLedgerTransactions.schoolId, schoolId),
          with: { bankAccount: true, createdBy: true },
          orderBy: [desc(accountLedgerTransactions.transactionDate)],
          limit: 50,
        }),
      ]),
    );

  if (!activeSchool) return null;

  const totalsRow = ((totalsResult as any).rows?.[0] || (totalsResult as any)[0] || {}) as any;
  const totalFeeInflow = parseFloat(totalsRow.total_fees || "0");
  const totalNonFeeInflow = parseFloat(totalsRow.total_incomes || "0");
  const totalInflow = totalFeeInflow + totalNonFeeInflow;
  const totalOutflow = parseFloat(totalsRow.total_approved_expenses || "0");
  const netCashFlow = totalInflow - totalOutflow;
  const totalTreasury = banks.reduce(
    (sum, b) => sum + parseFloat(b.currentBalance || "0"),
    0,
  );
  const mappedBanks = banks.map((b) => ({
    id: b.id,
    bankName: b.bankName,
    accountNumber: b.accountNumber,
    currentBalance: parseFloat(b.currentBalance || "0"),
    branchName: b.branchName || undefined,
    isActive: b.isActive,
  }));
  const asOf = new Date().toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
  });

  const summary = {
    totalFeeInflow,
    totalNonFeeInflow,
    totalInflow,
    totalOutflow,
    netCashFlow,
    totalTreasury,
    mappedBanks,
    asOf,
  };

  await setCachedFinanceData(schoolId, "accounts_dashboard_summary", summary, {
    tags: [`school:${schoolId}`, `fin:accounts:${schoolId}`, `fin:payments:${schoolId}`],
  });

  return {
    userRole: ctx.role,
    activeSchool: { id: activeSchool.id, name: activeSchool.name },
    summary,
    pendingExpenses: pendingExpensesRaw.map((v) => ({
      id: v.id,
      voucherNumber: v.voucherNumber,
      expenseHeadName: v.expenseHead?.name || "Operational Expense",
      vendorName: v.vendorName || undefined,
      amount: parseFloat(v.amount || "0"),
      paymentMode: v.paymentMode,
      entryDate: v.entryDate
        ? new Date(v.entryDate).toISOString()
        : new Date().toISOString(),
      remarks: v.remarks || undefined,
    })),
    pendingExpensesTotal: pendingExpensesRaw.reduce(
      (sum, v) => sum + parseFloat(v.amount || "0"),
      0,
    ),
    pendingExpensesCount: pendingExpensesRaw.length,
    mappedLedger: ledgerEntries.map((e) => ({
      id: e.id,
      transactionNumber: e.transactionNumber,
      transactionType: e.transactionType,
      sourceType: e.sourceType,
      amount: parseFloat(e.amount || "0"),
      balanceAfter: e.balanceAfter || undefined,
      description: e.description || undefined,
      transactionDate: e.transactionDate
        ? new Date(e.transactionDate).toISOString()
        : new Date().toISOString(),
      bankName: e.bankAccount?.bankName || undefined,
    })),
  };
}

export async function getAccountantDashboardPageDataForActor(ayId?: string) {
  const { ctx, school } = await requireAccountingAccess("/accountant/dashboard", [
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
  ]);
  const schoolId = school.id;
  const now = new Date();
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const dashboardData = await withTenant(schoolId, async (tx) => {
    const metaRes = await tx.execute(sql`
      SELECT
        COALESCE((
          SELECT json_agg(
            json_build_object('id', ay.id, 'label', ay.label, 'isActive', ay.is_active)
            ORDER BY ay.start_date DESC
          )
          FROM academic_years ay
          WHERE ay.school_id = ${schoolId}
        ), '[]'::json) AS years,
        COALESCE((
          SELECT json_agg(
            json_build_object('id', c.id, 'displayName', c.display_name, 'sortOrder', c.sort_order)
            ORDER BY c.sort_order ASC
          )
          FROM classes c
          WHERE c.school_id = ${schoolId}
        ), '[]'::json) AS classes
    `);

    const metaRow = (metaRes.rows?.[0] || {}) as {
      years?: Array<{ id: string; label: string; isActive: boolean }>;
      classes?: Array<{ id: string; displayName: string; sortOrder: number }>;
    };

    const academicYearsList = Array.isArray(metaRow.years) ? metaRow.years : [];
    const allClasses = Array.isArray(metaRow.classes) ? metaRow.classes : [];

    const selectedYear =
      (ayId ? academicYearsList.find((ay) => ay.id === ayId) : null) ||
      academicYearsList.find((ay) => ay.isActive) ||
      academicYearsList[0];

    const selectedAyId = selectedYear?.id || "";
    const ayFilter = selectedAyId ? sql`AND fi.academic_year_id = ${selectedAyId}` : sql``;

    const aggRes = await tx.execute(sql`
      WITH collection_kpis AS (
        SELECT
          COALESCE(SUM(CASE WHEN fp.payment_date >= ${todayStart} THEN fp.amount_paid ELSE 0 END), 0)::float AS today_collected,
          COUNT(fp.id) FILTER (WHERE fp.payment_date >= ${todayStart})::int AS today_count,
          COALESCE(SUM(CASE WHEN fp.payment_date >= ${monthStart} THEN fp.amount_paid ELSE 0 END), 0)::float AS mtd_collected,
          COUNT(fp.id) FILTER (WHERE fp.payment_date >= ${monthStart})::int AS mtd_count
        FROM fee_payments fp
        JOIN fee_invoices fi ON fi.id = fp.fee_invoice_id
        WHERE fp.school_id = ${schoolId}
          AND fp.is_cancelled = false
          AND fp.status != 'REVERSED'
          ${ayFilter}
      ),
      dues_kpis AS (
        SELECT
          COALESCE(SUM(fi.balance_amount), 0)::float AS total_dues,
          COUNT(fi.id)::int AS open_invoices_count,
          COALESCE(SUM(CASE WHEN fi.due_date < ${now} OR fi.status = 'OVERDUE' THEN fi.balance_amount ELSE 0 END), 0)::float AS overdue_dues,
          COUNT(fi.id) FILTER (WHERE fi.due_date < ${now} OR fi.status = 'OVERDUE')::int AS overdue_count
        FROM fee_invoices fi
        WHERE fi.school_id = ${schoolId}
          AND fi.deleted_at IS NULL
          AND fi.status NOT IN ('PAID', 'WAIVED', 'CANCELLED')
          AND CAST(fi.balance_amount AS numeric) > 0
          ${ayFilter}
      ),
      mode_breakdown AS (
        SELECT
          fp.payment_method AS mode,
          COALESCE(SUM(fp.amount_paid), 0)::float AS amount,
          COUNT(fp.id)::int AS count
        FROM fee_payments fp
        JOIN fee_invoices fi ON fi.id = fp.fee_invoice_id
        WHERE fp.school_id = ${schoolId}
          AND fp.is_cancelled = false
          AND fp.status != 'REVERSED'
          ${ayFilter}
        GROUP BY fp.payment_method
        ORDER BY amount DESC
      ),
      class_collections AS (
        SELECT
          s.current_class_id AS "classId",
          COALESCE(SUM(fp.amount_paid), 0)::float AS collected,
          COUNT(fp.id)::int AS payments_count
        FROM fee_payments fp
        JOIN fee_invoices fi ON fi.id = fp.fee_invoice_id
        JOIN students s ON s.id = fp.student_id
        WHERE fp.school_id = ${schoolId}
          AND fp.is_cancelled = false
          AND fp.status != 'REVERSED'
          AND s.current_class_id IS NOT NULL
          ${ayFilter}
        GROUP BY s.current_class_id
      ),
      recent_tx AS (
        SELECT
          fp.id,
          fp.receipt_number AS "receiptNumber",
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
        LIMIT 15
      ),
      pending_refund_stats AS (
        SELECT COUNT(fr.id)::int AS cnt
        FROM fee_refunds fr
        JOIN fee_payments fp ON fp.id = fr.fee_payment_id
        JOIN fee_invoices fi ON fi.id = fp.fee_invoice_id
        WHERE fr.school_id = ${schoolId}
          AND fr.status = 'PENDING'
          ${ayFilter}
      ),
      pending_refund_list AS (
        SELECT
          fr.id,
          fr.refund_amount::float AS "refundAmount",
          fr.reason,
          fr.created_at AS "createdAt",
          fp.receipt_number AS "receiptNumber",
          s.admission_number AS "admissionNumber",
          s.first_name_encrypted AS "firstNameEncrypted",
          s.last_name_encrypted AS "lastNameEncrypted"
        FROM fee_refunds fr
        JOIN fee_payments fp ON fp.id = fr.fee_payment_id
        JOIN fee_invoices fi ON fi.id = fp.fee_invoice_id
        JOIN students s ON s.id = fp.student_id
        WHERE fr.school_id = ${schoolId}
          AND fr.status = 'PENDING'
          ${ayFilter}
        ORDER BY fr.created_at DESC
        LIMIT 10
      ),
      brs_pending AS (
        SELECT COUNT(*)::int AS cnt
        FROM account_ledger_transactions alt
        WHERE alt.school_id = ${schoolId}
          AND alt.bank_account_id IS NOT NULL
          AND alt.bank_reconciliation_status = 'UNRECONCILED'
      ),
      failed_gateway AS (
        SELECT
          pgl.id,
          pgl.gateway,
          pgl.gateway_order_id AS "gatewayOrderId",
          pgl.gateway_payment_id AS "gatewayPaymentId",
          pgl.amount::float AS amount,
          pgl.created_at AS "createdAt",
          fi.invoice_number AS "invoiceNumber"
        FROM payment_gateway_logs pgl
        LEFT JOIN fee_invoices fi ON fi.id = pgl.fee_invoice_id
        WHERE pgl.school_id = ${schoolId}
          AND pgl.status = 'FAILED'
          ${selectedAyId ? sql`AND (fi.academic_year_id = ${selectedAyId} OR pgl.fee_invoice_id IS NULL)` : sql``}
        ORDER BY pgl.created_at DESC
        LIMIT 10
      )
      SELECT
        (SELECT row_to_json(collection_kpis) FROM collection_kpis) AS collection_kpis,
        (SELECT row_to_json(dues_kpis) FROM dues_kpis) AS dues_kpis,
        COALESCE((SELECT json_agg(mode_breakdown) FROM mode_breakdown), '[]'::json) AS mode_breakdown,
        COALESCE((SELECT json_agg(class_collections) FROM class_collections), '[]'::json) AS class_collections,
        COALESCE((SELECT json_agg(recent_tx) FROM recent_tx), '[]'::json) AS recent_tx,
        (SELECT cnt FROM pending_refund_stats) AS pending_refunds_count,
        COALESCE((SELECT json_agg(pending_refund_list) FROM pending_refund_list), '[]'::json) AS pending_refunds,
        (SELECT cnt FROM brs_pending) AS pending_brs_count,
        COALESCE((SELECT json_agg(failed_gateway) FROM failed_gateway), '[]'::json) AS failed_gateway
    `);

    const row = (aggRes.rows?.[0] || {}) as any;
    const colKpi = row.collection_kpis || {};
    const dueKpi = row.dues_kpis || {};
    const classMap = new Map(allClasses.map((c) => [c.id, c.displayName]));
    const classOrderMap = new Map(allClasses.map((c) => [c.id, c.sortOrder]));

    const rawModes = Array.isArray(row.mode_breakdown) ? row.mode_breakdown : [];
    const totalModeAmt = rawModes.reduce((s: number, m: any) => s + Number(m.amount || 0), 0);

    const modeBreakdown = rawModes.map((m: any) => {
      const amount = Number(m.amount || 0);
      return {
        mode: m.mode || "CASH",
        amount,
        count: Number(m.count || 0),
        percentage: totalModeAmt > 0 ? Math.round((amount / totalModeAmt) * 100) : 0,
      };
    });

    const rawClasses = Array.isArray(row.class_collections) ? row.class_collections : [];
    const classCollections = rawClasses
      .map((c: any) => ({
        classId: c.classId,
        className: classMap.get(c.classId) || "Class",
        sortOrder: classOrderMap.get(c.classId) ?? 999,
        collected: Number(c.collected || 0),
        paymentsCount: Number(c.payments_count || 0),
      }))
      .sort((a: any, b: any) => a.sortOrder - b.sortOrder)
      .map(({ sortOrder: _s, ...rest }: any) => rest);

    const recentTransactions = (Array.isArray(row.recent_tx) ? row.recent_tx : []).map(
      (t: any) => {
        const fn = decryptData(t.firstNameEncrypted) || "";
        const ln = decryptData(t.lastNameEncrypted) || "";
        return {
          id: t.id,
          receiptNumber: t.receiptNumber,
          studentName: `${fn} ${ln}`.trim() || "Student",
          admissionNumber: t.admissionNumber || "N/A",
          amount: Number(t.amount || 0),
          paymentMethod: t.paymentMethod,
          paymentDate: t.paymentDate
            ? new Date(t.paymentDate).toISOString()
            : new Date().toISOString(),
        };
      },
    );

    const pendingRefunds = (
      Array.isArray(row.pending_refunds) ? row.pending_refunds : []
    ).map((r: any) => {
      const fn = decryptData(r.firstNameEncrypted) || "";
      const ln = decryptData(r.lastNameEncrypted) || "";
      return {
        id: r.id,
        receiptNumber: r.receiptNumber || "N/A",
        studentName: `${fn} ${ln}`.trim() || "Student",
        admissionNumber: r.admissionNumber || "N/A",
        refundAmount: Number(r.refundAmount || 0),
        reason: r.reason || "",
        createdAt: r.createdAt
          ? new Date(r.createdAt).toISOString()
          : new Date().toISOString(),
      };
    });

    const failedPayments = (
      Array.isArray(row.failed_gateway) ? row.failed_gateway : []
    ).map((f: any) => ({
      id: f.id,
      gateway: f.gateway || "RAZORPAY",
      gatewayOrderId: f.gatewayOrderId || "N/A",
      gatewayPaymentId: f.gatewayPaymentId || null,
      invoiceNumber: f.invoiceNumber || "N/A",
      amount: Number(f.amount || 0),
      createdAt: f.createdAt
        ? new Date(f.createdAt).toISOString()
        : new Date().toISOString(),
    }));

    return {
      schoolName: school.name,
      academicYearsList,
      selectedAyId,
      kpis: {
        todayCollected: Number(colKpi.today_collected || 0),
        todayCount: Number(colKpi.today_count || 0),
        mtdCollected: Number(colKpi.mtd_collected || 0),
        mtdCount: Number(colKpi.mtd_count || 0),
        totalDues: Number(dueKpi.total_dues || 0),
        openInvoicesCount: Number(dueKpi.open_invoices_count || 0),
        overdueDues: Number(dueKpi.overdue_dues || 0),
        overdueCount: Number(dueKpi.overdue_count || 0),
        pendingRefundsCount: Number(row.pending_refunds_count || 0),
        pendingBrsCount: Number(row.pending_brs_count || 0),
      },
      modeBreakdown,
      classCollections,
      recentTransactions,
      pendingRefunds,
      failedPayments,
    };
  });

  const monthStartIso = new Date(
    new Date().getFullYear(),
    new Date().getMonth(),
    1,
  )
    .toISOString()
    .slice(0, 10);
  const todayIso = new Date().toISOString().slice(0, 10);

  const [subLedger, mtdIe] = await Promise.all([
    getSubLedgerReport(school.id, todayIso).catch(() => null),
    generateIncomeExpenditureReport(school.id, {
      startDate: monthStartIso,
      endDate: todayIso,
    }).catch(() => null),
  ]);

  const totalRteReceivable = (subLedger?.rteReceivables || []).reduce(
    (s, r) => s + Number(r.totalOutstanding || 0),
    0,
  );
  const totalPayables = (subLedger?.creditors || []).reduce(
    (s, r) => s + Number(r.totalOutstanding || 0),
    0,
  );

  return {
    userRole: ctx.role,
    dashboardData,
    totalRteReceivable,
    totalPayables,
    mtdIncome: mtdIe?.totalIncome || 0,
    mtdExpenditure: mtdIe?.totalExpenditure || 0,
  };
}

export async function getBankAccountsPageDataForActor() {
  const { ctx, school } = await requireAccountingAccess("/school/accounts/bank-accounts");
  const accounts = await withTenant(school.id, (tx) =>
    tx.query.bankAccounts.findMany({
      where: eq(bankAccounts.schoolId, school.id),
      orderBy: [desc(bankAccounts.createdAt)],
    }),
  );
  return {
    userRole: ctx.role,
    canManageBanks: ctx.role === "SUPER_ADMIN" || ctx.role === "SCHOOL_ADMIN",
    accounts,
  };
}

export async function getExpenseHeadsPageDataForActor() {
  const { ctx, school } = await requireAccountingAccess("/school/accounts/expense-heads");
  const heads = await withTenant(school.id, (tx) =>
    tx.query.expenseHeads.findMany({
      where: eq(expenseHeads.schoolId, school.id),
      with: { vouchers: true },
      orderBy: [desc(expenseHeads.createdAt)],
    }),
  );
  return {
    userRole: ctx.role,
    heads,
  };
}

export async function getExpensesPageDataForActor() {
  const { ctx, school } = await requireAccountingAccess("/school/accounts/expenses");
  const [vouchersList, activeHeads, activeBanks] = await withTenant(school.id, (tx) =>
    Promise.all([
      tx.query.expenseVouchers.findMany({
        where: eq(expenseVouchers.schoolId, school.id),
        with: {
          expenseHead: true,
          bankAccount: true,
          createdBy: true,
          approvedBy: true,
        },
        orderBy: [desc(expenseVouchers.entryDate)],
        limit: 100,
      }),
      tx.query.expenseHeads.findMany({
        where: eq(expenseHeads.schoolId, school.id),
        orderBy: [desc(expenseHeads.name)],
      }),
      tx.query.bankAccounts.findMany({
        where: eq(bankAccounts.schoolId, school.id),
        orderBy: [desc(bankAccounts.bankName)],
      }),
    ]),
  );
  return {
    userRole: ctx.role,
    canApprove: ctx.role === "SUPER_ADMIN" || ctx.role === "SCHOOL_ADMIN",
    vouchers: vouchersList,
    activeHeads,
    activeBanks,
  };
}

export async function getIncomeHeadsPageDataForActor() {
  const { ctx, school } = await requireAccountingAccess("/school/accounts/income-heads");
  const heads = await withTenant(school.id, (tx) =>
    tx.query.incomeHeads.findMany({
      where: eq(incomeHeads.schoolId, school.id),
      with: { vouchers: true },
      orderBy: [desc(incomeHeads.createdAt)],
    }),
  );
  return {
    userRole: ctx.role,
    heads,
  };
}

export async function getIncomesPageDataForActor() {
  const { ctx, school } = await requireAccountingAccess("/school/accounts/incomes");
  const [vouchersList, activeHeads, activeBanks] = await withTenant(school.id, (tx) =>
    Promise.all([
      tx.query.incomeVouchers.findMany({
        where: eq(incomeVouchers.schoolId, school.id),
        with: {
          incomeHead: true,
          bankAccount: true,
          createdBy: true,
        },
        orderBy: [desc(incomeVouchers.entryDate)],
        limit: 100,
      }),
      tx.query.incomeHeads.findMany({
        where: eq(incomeHeads.schoolId, school.id),
        orderBy: [desc(incomeHeads.name)],
      }),
      tx.query.bankAccounts.findMany({
        where: eq(bankAccounts.schoolId, school.id),
        orderBy: [desc(bankAccounts.bankName)],
      }),
    ]),
  );
  return {
    userRole: ctx.role,
    vouchers: vouchersList,
    activeHeads,
    activeBanks,
  };
}

export async function getTrialBalanceForActor(filters?: {
  startDate?: string | undefined;
  endDate?: string | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);
  const report = await generateTrialBalanceReport(school.id, {
    startDate: filters?.startDate || null,
    endDate: filters?.endDate || null,
  });
  return {
    userRole: ctx.role,
    schoolName: school.name,
    report,
  };
}

export async function getIncomeExpenditureForActor(filters?: {
  startDate?: string | undefined;
  endDate?: string | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);
  const report = await generateIncomeExpenditureReport(school.id, {
    startDate: filters?.startDate || null,
    endDate: filters?.endDate || null,
  });
  return {
    userRole: ctx.role,
    schoolName: school.name,
    report,
  };
}

export async function getBalanceSheetForActor(filters?: {
  asOfDate?: string | undefined;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "ACCOUNTANT"] as const);
  const school = await requireSchool(ctx);
  const report = await generateBalanceSheetReport(school.id, {
    asOfDate: filters?.asOfDate || null,
  });
  return {
    userRole: ctx.role,
    schoolName: school.name,
    report,
  };
}

export async function getConcessionSummaryPageDataForActor(academicYearId?: string | null) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);
  const ayParam = academicYearId || "all";
  const filterKey = { academicYearId: ayParam };

  const allYears = await withTenant(school.id, (tx) =>
    tx.query.academicYears.findMany({
      where: eq(academicYears.schoolId, school.id),
      orderBy: [desc(academicYears.startDate)],
    }),
  );

  let report = await getCachedFinanceData<any>(
    school.id,
    "concessions_summary",
    filterKey,
  );

  if (!report) {
    report = await generateConcessionSummaryReport(school.id, academicYearId || null);
    await setCachedFinanceData(school.id, "concessions_summary", report, {
      tags: [`school:${school.id}`, `fin:concessions:${school.id}`],
      params: filterKey,
    });
  }

  return {
    userRole: ctx.role,
    schoolName: school.name,
    yearOptions: allYears.map((y) => ({
      id: y.id,
      label: y.label,
      isActive: y.isActive,
      isLocked: y.isLocked,
    })),
    report,
  };
}

export async function getConcessionSummaryReportForActor(academicYearId?: string | null) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);
  const report = await generateConcessionSummaryReport(school.id, academicYearId);
  return { success: true as const, data: report };
}
