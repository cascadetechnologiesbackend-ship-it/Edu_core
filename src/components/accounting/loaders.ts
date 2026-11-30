import { redirect } from "next/navigation";
import { and, desc, eq, inArray } from "drizzle-orm";
import { withTenant } from "@/db";
import {
  academicYears,
  auditLogs,
  bankAccounts,
  chartOfAccounts,
  fiscalPeriods,
  vouchers,
} from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getDayBook } from "@schoolmitra/backend/lib/dayBookService";
import { getAccountLedgerStatement } from "@schoolmitra/backend/lib/ledgerStatementService";
import { getChartOfAccountsTree } from "@schoolmitra/backend/lib/chartOfAccountsEngine";
import { getSchoolAccountingSettings } from "@schoolmitra/backend/lib/erpAccountingPostingService";
import {
  listAccountingVendors,
  listCostCentres,
  listBudgetsWithVariance,
} from "@schoolmitra/backend/lib/tallyMastersService";
import {
  listChequeInstruments,
  getPettyCashDashboardData,
} from "@schoolmitra/backend/lib/chequeAndPettyCashService";
import { getSubLedgerReport } from "@schoolmitra/backend/lib/subLedgerService";
import { getBrsReport } from "@schoolmitra/backend/lib/bankReconciliationService";
import { previewYearEndClosing } from "@schoolmitra/backend/lib/yearEndClosingService";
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
} from "@schoolmitra/backend/lib/financialReportsEngine";

const STAFF_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "ACCOUNTANT",
] as const;

const APPROVER_ROLES = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const;
const CLOSING_ROLES = ["SUPER_ADMIN", "PRINCIPAL"] as const;

export async function requireAccountingPage(
  routePath: string,
  allowedRoles: readonly string[] = STAFF_ROLES,
) {
  const ctx = await requireAuth(allowedRoles as any);
  const access = assertRouteAccess(ctx.role, routePath, {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");
  const school = await requireSchool(ctx);
  return { ctx, school };
}

export async function loadVouchersPageData(routePath: string) {
  const { ctx, school } = await requireAccountingPage(routePath);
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

export async function loadApprovalsPageData(routePath: string) {
  const { school } = await requireAccountingPage(routePath, APPROVER_ROLES);
  const data = await withTenant(school.id, async (tx) => {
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
  return data;
}

export async function loadDayBookPageData(
  routePath: string,
  startDate?: string,
  endDate?: string,
) {
  const { school } = await requireAccountingPage(routePath);
  const s = startDate || "2026-04-01";
  const e = endDate || new Date().toISOString().slice(0, 10);
  const res = await getDayBook(school.id, { startDate: s, endDate: e });
  return { startDate: s, endDate: e, ...res };
}

export async function loadCoaDirectoryPageData(routePath: string) {
  const { ctx, school } = await requireAccountingPage(routePath);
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

export async function loadVendorsPageData(routePath: string) {
  const { ctx, school } = await requireAccountingPage(routePath);
  const vendors = await listAccountingVendors(school.id);
  return {
    vendors,
    userRole: ctx.role,
    canMutate: ctx.role !== "PRINCIPAL",
  };
}

export async function loadCostCentresPageData(routePath: string) {
  const { ctx, school } = await requireAccountingPage(routePath);
  const costCentres = await listCostCentres(school.id);
  return {
    costCentres,
    userRole: ctx.role,
    canMutate: ctx.role !== "PRINCIPAL",
  };
}

export async function loadBudgetsPageData(routePath: string, ayId?: string) {
  const { ctx, school } = await requireAccountingPage(routePath);
  const budgetData = await listBudgetsWithVariance(school.id, ayId);
  return {
    ...budgetData,
    userRole: ctx.role,
    canMutate: ctx.role === "SUPER_ADMIN" || ctx.role === "SCHOOL_ADMIN",
  };
}

export async function loadLedgerPageData(
  routePath: string,
  accountId: string,
  startDate?: string,
  endDate?: string,
) {
  const { ctx, school } = await requireAccountingPage(routePath);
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

export async function loadSubLedgersPageData(routePath: string) {
  const { ctx, school } = await requireAccountingPage(routePath);
  const report = await getSubLedgerReport(school.id);
  return {
    ...report,
    userRole: ctx.role,
  };
}

export async function loadBrsPageData(routePath: string, bankAccountId?: string) {
  const { ctx, school } = await requireAccountingPage(routePath, [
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
  const report = selectedBankId
    ? await getBrsReport(school.id, selectedBankId)
    : null;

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

export async function loadReportsPageData(
  routePath: string,
  startDate?: string,
  endDate?: string,
) {
  const { ctx, school } = await requireAccountingPage(routePath);
  const s = startDate || "2026-04-01";
  const e = endDate || new Date().toISOString().slice(0, 10);

  const ay = await withTenant(school.id, (tx) =>
    tx.query.academicYears.findFirst({
      where: and(eq(academicYears.schoolId, school.id), eq(academicYears.isActive, true)),
      columns: { id: true },
    }),
  );

  // Stagger heavy multi-report aggregation in bounded batches of 3 to protect pg pool headroom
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

export async function loadReceiptsPaymentsPageData(
  routePath: string,
  startDate?: string,
  endDate?: string,
) {
  const { ctx, school } = await requireAccountingPage(routePath);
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

export async function loadYearEndClosingPageData(routePath: string) {
  const { ctx, school } = await requireAccountingPage(routePath, [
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

export async function loadVoucherAuditPageData(routePath: string) {
  const { school } = await requireAccountingPage(routePath);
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

export async function loadChequesPageData(routePath: string) {
  const { ctx, school } = await requireAccountingPage(routePath);
  const data = await listChequeInstruments(school.id);
  return {
    ...data,
    userRole: ctx.role,
    canMutate: ctx.role !== "PRINCIPAL",
  };
}

export async function loadPettyCashPageData(routePath: string) {
  const { ctx, school } = await requireAccountingPage(routePath);
  const data = await getPettyCashDashboardData(school.id);
  return {
    ...data,
    userRole: ctx.role,
    canMutate: ctx.role !== "PRINCIPAL",
    canConfigureFloat: ["SUPER_ADMIN", "SCHOOL_ADMIN"].includes(ctx.role),
  };
}
