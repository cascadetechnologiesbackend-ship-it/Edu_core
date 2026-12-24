import { and, desc, eq, gte, lte } from "drizzle-orm";
import ExcelJS from "exceljs";
import { withTenant } from "@schoolmitra/database";
import {
  academicYears,
  chartOfAccounts,
  costCentres,
  schools,
  vouchers,
} from "@schoolmitra/database/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { getDayBook } from "@/lib/dayBookService";
import { getAccountLedgerStatement } from "@/lib/ledgerStatementService";
import { getSubLedgerReport } from "@/lib/subLedgerService";
import { getBrsReport } from "@/lib/bankReconciliationService";
import {
  generateTrialBalanceReport,
  generateIncomeExpenditureReport,
  generateBalanceSheetReport,
  generateReceiptsAndPaymentsReport,
  generateBudgetVsActualReport,
  generateGstSummaryReport,
  generateTdsPayableReport,
  generateCashFlowReport,
  generateConcessionSummaryReport,
} from "@/lib/financialReportsEngine";
import {
  exportRowsToCsv,
  exportRowsToXlsx,
  generateTallyXml,
} from "@/lib/exportService";

export interface AccountingExportParams {
  report?: string | undefined;
  format?: string | undefined;
  startDate?: string | undefined;
  endDate?: string | undefined;
  accountId?: string | undefined;
  bankAccountId?: string | undefined;
}

export interface AccountingExportResult {
  contentType: string;
  filename: string;
  body: string | Buffer;
}

function sanitizeFilenamePart(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64) || "report";
}

export async function generateAccountingExportForActor(
  params: AccountingExportParams,
): Promise<AccountingExportResult> {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "ACCOUNTANT",
  ] as const);
  const school = await requireSchool(ctx);

  const report = (params.report || "day-book").trim();
  const format = (params.format || "csv").trim().toLowerCase();
  const startDate = params.startDate || "2026-04-01";
  const endDate = params.endDate || new Date().toISOString().slice(0, 10);
  const accountId = params.accountId || "";
  const bankAccountId = params.bankAccountId || "";

  if (format === "tally" || report === "tally") {
    const tallyData = await withTenant(school.id, async (tx) => {
      const [sch, coa, ccRows, vRows] = await Promise.all([
        tx.query.schools.findFirst({
          where: eq(schools.id, school.id),
          columns: { name: true },
        }),
        tx.query.chartOfAccounts.findMany({
          where: and(
            eq(chartOfAccounts.schoolId, school.id),
            eq(chartOfAccounts.isActive, true),
          ),
        }),
        tx.query.costCentres.findMany({
          where: and(
            eq(costCentres.schoolId, school.id),
            eq(costCentres.isActive, true),
          ),
        }),
        tx.query.vouchers.findMany({
          where: and(
            eq(vouchers.schoolId, school.id),
            eq(vouchers.status, "POSTED"),
            gte(vouchers.voucherDate, startDate),
            lte(vouchers.voucherDate, endDate),
          ),
          with: { lines: true },
        }),
      ]);

      const accMap = new Map(coa.map((c) => [c.id, c.name]));
      const ccMap = new Map(ccRows.map((c) => [c.id, c.name]));
      return generateTallyXml({
        schoolName: sch?.name || school.name,
        accounts: coa.map((c) => ({
          code: c.code,
          name: c.name,
          type: c.type,
          subGroup: c.subGroup,
        })),
        costCentres: ccRows.map((c) => ({
          code: c.code,
          name: c.name,
          category: c.category,
        })),
        vouchers: vRows.map((v) => ({
          voucherNumber: v.voucherNumber,
          voucherType: v.voucherType,
          voucherDate: v.voucherDate,
          narration: v.narration,
          status: v.status,
          lines: v.lines.map((l) => ({
            accountName: accMap.get(l.accountId) || "Suspense",
            debitAmount: l.debitAmount,
            creditAmount: l.creditAmount,
            costCentreName:
              (l.costCentreId ? ccMap.get(l.costCentreId) : null) ||
              (v.costCentreId ? ccMap.get(v.costCentreId) : null) ||
              null,
          })),
        })),
      });
    });

    return {
      contentType: "application/xml; charset=utf-8",
      filename: `tally-export-${sanitizeFilenamePart(startDate)}-${sanitizeFilenamePart(endDate)}.xml`,
      body: tallyData,
    };
  }

  let title = "Accounting Report";
  const filterSummary = `Period ${startDate} to ${endDate}`;
  let headers: string[] = [];
  let rows: Array<Array<string | number>> = [];

  if (report === "day-book") {
    title = "Day Book";
    const data = await getDayBook(school.id, { startDate, endDate });
    headers = ["Date", "Voucher", "Type", "Account", "Debit", "Credit", "Narration"];
    rows = data.rows.map((r) => [
      r.transactionDate,
      r.voucherNumber || r.transactionNumber,
      r.voucherType || "",
      `${r.accountCode} - ${r.accountName}`,
      r.debitAmount,
      r.creditAmount,
      r.narration,
    ]);
  } else if (report === "ledger" && accountId) {
    const data = await getAccountLedgerStatement(
      school.id,
      accountId,
      startDate,
      endDate,
    );
    title = `Ledger Statement - ${data.account.code} ${data.account.name}`;
    headers = ["Date", "Transaction", "Voucher", "Description", "Debit", "Credit", "Balance"];
    rows = data.lines.map((l) => [
      l.date,
      l.transactionNumber,
      l.voucherNumber || "",
      l.description,
      l.debitAmount,
      l.creditAmount,
      l.runningBalance,
    ]);
  } else if (report === "sub-ledgers") {
    title = "Sub-Ledger Outstanding & Aging";
    const data = await getSubLedgerReport(school.id, endDate);
    headers = ["Party Type", "Party", "Ref", "0-30", "31-60", "61-90", "90+", "Total"];
    rows = [...data.debtors, ...data.rteReceivables, ...data.creditors].map((p) => [
      p.partyType,
      p.partyLabel,
      p.referenceCode,
      p.bucket0_30,
      p.bucket31_60,
      p.bucket61_90,
      p.bucket90Plus,
      p.totalOutstanding,
    ]);
  } else if (report === "brs" && bankAccountId) {
    title = "Bank Reconciliation Statement";
    const data = await getBrsReport(school.id, bankAccountId);
    headers = ["Date", "Direction", "Reference", "Description", "Amount", "Matched"];
    rows = data.allStatementItems.map((s) => [
      s.statementDate,
      s.direction,
      s.reference || "",
      s.description,
      s.amount,
      s.ledgerTransactionId ? "MATCHED" : "UNMATCHED",
    ]);
  } else if (report === "gst") {
    title = "GST Summary";
    const data = await generateGstSummaryReport(school.id, { startDate, endDate });
    headers = ["Tax Rate %", "Vouchers", "Taxable", "CGST", "SGST", "Total Tax"];
    rows = data.rows.map((r) => [
      r.taxRate,
      r.voucherCount,
      r.taxableAmount,
      r.cgstAmount,
      r.sgstAmount,
      r.totalTaxAmount,
    ]);
  } else if (report === "tds") {
    title = "TDS Payable";
    const data = await generateTdsPayableReport(school.id, { startDate, endDate });
    headers = ["Date", "Voucher", "Gross", "TDS %", "TDS Payable", "Net"];
    rows = data.rows.map((r) => [
      r.voucherDate,
      r.voucherNumber,
      r.grossAmount,
      r.tdsRate,
      r.tdsPayable,
      r.netPayable,
    ]);
  } else if (report === "cash-flow") {
    title = "Monthly Cash Flow";
    const data = await generateCashFlowReport(school.id, { startDate, endDate });
    headers = ["Month", "Inflow", "Outflow", "Net Cash Flow"];
    rows = data.rows.map((r) => [r.month, r.inflow, r.outflow, r.netCashFlow]);
  } else if (report === "income-expenditure") {
    title = "Income and Expenditure";
    const data = await generateIncomeExpenditureReport(school.id, { startDate, endDate });
    headers = ["Section", "Code", "Account", "Balance"];
    rows = [
      ...data.incomeRows.map((r) => ["INCOME", r.code, r.name, r.balance]),
      ...data.expenditureRows.map((r) => ["EXPENSE", r.code, r.name, r.balance]),
    ];
  } else if (report === "receipts-payments") {
    title = "Receipts & Payments Account";
    const data = await generateReceiptsAndPaymentsReport(school.id, { startDate, endDate });
    headers = ["Side", "Code", "Account Head", "Group", "Amount"];
    rows = [
      ["OPENING BALANCE", "1000", "Cash-in-Hand (Opening)", "Cash-in-Hand", data.openingCashBalance],
      ["OPENING BALANCE", "1010", "Bank Balances (Opening)", "Bank Accounts", data.openingBankBalance],
      ...data.receiptRows.map((r) => ["RECEIPT", r.code, r.name, r.subGroup, r.amount]),
      ...data.paymentRows.map((r) => ["PAYMENT", r.code, r.name, r.subGroup, r.amount]),
      ["CLOSING BALANCE", "1000", "Cash-in-Hand (Closing)", "Cash-in-Hand", data.closingCashBalance],
      ["CLOSING BALANCE", "1010", "Bank Balances (Closing)", "Bank Accounts", data.closingBankBalance],
    ];
  } else if (report === "budget") {
    title = "Budget vs Actual Report";
    const ay = await withTenant(school.id, (tx) =>
      tx.query.academicYears.findFirst({
        where: eq(academicYears.schoolId, school.id),
        orderBy: [desc(academicYears.isActive), desc(academicYears.startDate)],
        columns: { id: true },
      }),
    );
    const data = ay
      ? await generateBudgetVsActualReport(school.id, ay.id)
      : { rows: [] };
    headers = [
      "Code",
      "Account Head",
      "Type",
      "Budget Allocated",
      "Actual Spent",
      "Variance",
      "Utilization %",
    ];
    rows = data.rows.map((r) => {
      const b = Number(r.budgetAmount || 0);
      const a = Number(r.actualAmount || 0);
      const util = b > 0 ? `${((a / b) * 100).toFixed(1)}%` : "0.0%";
      return [
        r.code,
        r.name,
        r.type,
        r.budgetAmount,
        r.actualAmount,
        r.variance,
        util,
      ];
    });
  } else if (report === "balance-sheet") {
    title = "Balance Sheet";
    const data = await generateBalanceSheetReport(school.id, { asOfDate: endDate });
    headers = ["Section", "Code", "Account", "Balance"];
    rows = [
      ...data.assetRows.map((r) => ["ASSET", r.code, r.name, r.balance]),
      ...data.liabilityRows.map((r) => ["LIABILITY", r.code, r.name, r.balance]),
      ...data.equityRows.map((r) => ["EQUITY", r.code, r.name, r.balance]),
    ];
  } else {
    title = "Trial Balance";
    const data = await generateTrialBalanceReport(school.id, { startDate, endDate });
    headers = ["Code", "Account", "Type", "Net Debit", "Net Credit"];
    rows = data.rows.map((r) => [r.code, r.name, r.type, r.netDebit, r.netCredit]);
  }

  const safeReport = sanitizeFilenamePart(report);
  const safeEnd = sanitizeFilenamePart(endDate);

  if (format === "xlsx") {
    const buf = await exportRowsToXlsx(title, filterSummary, headers, rows);
    return {
      contentType:
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      filename: `${safeReport}-${safeEnd}.xlsx`,
      body: Buffer.from(buf),
    };
  }

  const csv = exportRowsToCsv(title, filterSummary, headers, rows);
  return {
    contentType: "text/csv; charset=utf-8",
    filename: `${safeReport}-${safeEnd}.csv`,
    body: csv,
  };
}

export async function exportFinancialReportExcelForActor(params: {
  reportType: "TRIAL_BALANCE" | "INCOME_EXPENDITURE" | "BALANCE_SHEET";
  startDate?: string | undefined;
  endDate?: string | undefined;
  asOfDate?: string | undefined;
}): Promise<{ success: boolean; base64?: string; filename?: string; message?: string }> {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SchoolMitra Financial Engine";
  workbook.created = new Date();

  const timestamp = new Date().toISOString().split("T")[0];

  if (params.reportType === "TRIAL_BALANCE") {
    const data = await generateTrialBalanceReport(school.id, {
      startDate: params.startDate || null,
      endDate: params.endDate || null,
    });

    const sheet = workbook.addWorksheet("Trial Balance");

    sheet.mergeCells("A1:E1");
    const titleCell = sheet.getCell("A1");
    titleCell.value = `${data.schoolName.toUpperCase()} — TRIAL BALANCE`;
    titleCell.font = { name: "Arial", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
    titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E3A8A" } };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };
    sheet.getRow(1).height = 30;

    sheet.mergeCells("A2:E2");
    const subCell = sheet.getCell("A2");
    const periodStr =
      data.startDate || data.endDate
        ? `Period: ${data.startDate?.split("T")[0] || "Inception"} to ${data.endDate?.split("T")[0] || "Present"}`
        : "All Historic Periods";
    subCell.value = `${periodStr} | Generated: ${new Date(data.generatedAt).toLocaleString("en-IN")}`;
    subCell.font = { name: "Arial", size: 10, italic: true };
    subCell.alignment = { horizontal: "center" };
    sheet.getRow(2).height = 20;

    sheet.getRow(4).values = [
      "Account Code",
      "Account Name",
      "Classification",
      "Debit (₹)",
      "Credit (₹)",
    ];
    const headerRow = sheet.getRow(4);
    headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
    headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF374151" } };
    headerRow.height = 24;

    sheet.columns = [
      { key: "code", width: 16 },
      { key: "name", width: 38 },
      { key: "type", width: 18 },
      { key: "debit", width: 18, style: { numFmt: "₹#,##0.00" } },
      { key: "credit", width: 18, style: { numFmt: "₹#,##0.00" } },
    ];

    data.rows.forEach((row) => {
      sheet.addRow({
        code: row.code,
        name: row.name,
        type: row.type,
        debit: row.netDebit,
        credit: row.netCredit,
      });
    });

    const totalRow = sheet.addRow({
      code: "TOTAL",
      name: "Sum of Balances",
      type: data.isBalanced ? "BALANCED" : "DISCREPANCY",
      debit: data.totalDebits,
      credit: data.totalCredits,
    });
    totalRow.font = { bold: true };
    totalRow.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: data.isBalanced ? "FFE5E7EB" : "FFFECACA" },
    };

    if (!data.isBalanced) {
      const discRow = sheet.addRow({
        code: "ALERT",
        name: "UNBALANCED TRIAL BALANCE DISCREPANCY",
        type: "OUT OF EQUILIBRIUM",
        debit: data.discrepancy,
        credit: 0,
      });
      discRow.font = { bold: true, color: { argb: "FF991B1B" } };
    }

    const buffer = await workbook.xlsx.writeBuffer();
    return {
      success: true,
      base64: Buffer.from(buffer).toString("base64"),
      filename: `Trial_Balance_${school.name.replace(/\s+/g, "_")}_${timestamp}.xlsx`,
    };
  }

  if (params.reportType === "INCOME_EXPENDITURE") {
    const data = await generateIncomeExpenditureReport(school.id, {
      startDate: params.startDate || null,
      endDate: params.endDate || null,
    });

    const sheet = workbook.addWorksheet("Income & Expenditure");

    sheet.mergeCells("A1:C1");
    const titleCell = sheet.getCell("A1");
    titleCell.value = `${data.schoolName.toUpperCase()} — INCOME & EXPENDITURE STATEMENT`;
    titleCell.font = { name: "Arial", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
    titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF065F46" } };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };
    sheet.getRow(1).height = 30;

    sheet.columns = [
      { key: "code", width: 18 },
      { key: "name", width: 44 },
      { key: "amount", width: 22, style: { numFmt: "₹#,##0.00" } },
    ];

    sheet.addRow([]);
    const incHeader = sheet.addRow(["", "A. INCOME & REVENUE HEADS", ""]);
    incHeader.font = { bold: true, size: 12, color: { argb: "FF065F46" } };

    data.incomeRows.forEach((r) => {
      sheet.addRow([r.code, r.name, r.netCredit > 0 ? r.netCredit : -r.netDebit]);
    });
    const totalIncRow = sheet.addRow(["", "Total Revenue (A)", data.totalIncome]);
    totalIncRow.font = { bold: true };

    sheet.addRow([]);
    const expHeader = sheet.addRow(["", "B. EXPENDITURE & OPERATING EXPENSES", ""]);
    expHeader.font = { bold: true, size: 12, color: { argb: "FF991B1B" } };

    data.expenditureRows.forEach((r) => {
      sheet.addRow([r.code, r.name, r.netDebit > 0 ? r.netDebit : -r.netCredit]);
    });
    const totalExpRow = sheet.addRow(["", "Total Expenditure (B)", data.totalExpenditure]);
    totalExpRow.font = { bold: true };

    sheet.addRow([]);
    const netRow = sheet.addRow([
      "",
      data.isSurplus ? "NET OPERATING SURPLUS (A - B)" : "NET OPERATING DEFICIT (A - B)",
      data.netSurplus,
    ]);
    netRow.font = {
      bold: true,
      size: 12,
      color: { argb: data.isSurplus ? "FF065F46" : "FF991B1B" },
    };
    netRow.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: data.isSurplus ? "FFD1FAE5" : "FFFEE2E2" },
    };

    const buffer = await workbook.xlsx.writeBuffer();
    return {
      success: true,
      base64: Buffer.from(buffer).toString("base64"),
      filename: `Income_Expenditure_${school.name.replace(/\s+/g, "_")}_${timestamp}.xlsx`,
    };
  }

  if (params.reportType === "BALANCE_SHEET") {
    const data = await generateBalanceSheetReport(school.id, {
      asOfDate: params.asOfDate || params.endDate || null,
    });

    const sheet = workbook.addWorksheet("Balance Sheet");

    sheet.mergeCells("A1:C1");
    const titleCell = sheet.getCell("A1");
    titleCell.value = `${data.schoolName.toUpperCase()} — BALANCE SHEET`;
    titleCell.font = { name: "Arial", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
    titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF312E81" } };
    titleCell.alignment = { horizontal: "center", vertical: "middle" };
    sheet.getRow(1).height = 30;

    sheet.columns = [
      { key: "code", width: 18 },
      { key: "name", width: 44 },
      { key: "amount", width: 22, style: { numFmt: "₹#,##0.00" } },
    ];

    sheet.addRow([]);
    const assetHeader = sheet.addRow(["", "1. ASSETS & RECEIVABLES", ""]);
    assetHeader.font = { bold: true, size: 12, color: { argb: "FF1E3A8A" } };

    data.assetRows.forEach((r) => {
      sheet.addRow([r.code, r.name, r.netDebit > 0 ? r.netDebit : -r.netCredit]);
    });
    const totalAssetRow = sheet.addRow(["", "TOTAL ASSETS (1)", data.totalAssets]);
    totalAssetRow.font = { bold: true };
    totalAssetRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDBEAFE" } };

    sheet.addRow([]);
    const liabHeader = sheet.addRow(["", "2. LIABILITIES & DEPOSITS", ""]);
    liabHeader.font = { bold: true, size: 12, color: { argb: "FF9A3412" } };

    data.liabilityRows.forEach((r) => {
      sheet.addRow([r.code, r.name, r.netCredit > 0 ? r.netCredit : -r.netDebit]);
    });
    const totalLiabRow = sheet.addRow(["", "Total Liabilities (2A)", data.totalLiabilities]);
    totalLiabRow.font = { bold: true };

    sheet.addRow([]);
    const eqHeader = sheet.addRow(["", "3. EQUITY & ACCUMULATED RESERVES", ""]);
    eqHeader.font = { bold: true, size: 12, color: { argb: "FF4C1D95" } };

    data.equityRows.forEach((r) => {
      sheet.addRow([r.code, r.name, r.netCredit > 0 ? r.netCredit : -r.netDebit]);
    });
    sheet.addRow([
      "3999",
      "Current Period Operating Surplus/(Deficit)",
      data.currentPeriodSurplus,
    ]);
    const totalEqRow = sheet.addRow([
      "",
      "Total Equity & Reserves (2B)",
      data.totalEquityAndSurplus,
    ]);
    totalEqRow.font = { bold: true };

    sheet.addRow([]);
    const totalLiabEqRow = sheet.addRow([
      "",
      "TOTAL LIABILITIES & EQUITY (2A + 2B)",
      data.totalLiabilitiesAndEquity,
    ]);
    totalLiabEqRow.font = { bold: true, size: 11 };
    totalLiabEqRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3E8FF" } };

    sheet.addRow([]);
    const tieRow = sheet.addRow([
      "EQUILIBRIUM",
      data.isTiedOut
        ? "BALANCE SHEET TIED OUT (Assets == Liab + Equity)"
        : "TIE-OUT IMBALANCE DETECTED",
      data.tieOutDifference,
    ]);
    tieRow.font = {
      bold: true,
      color: { argb: data.isTiedOut ? "FF065F46" : "FF991B1B" },
    };
    tieRow.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: data.isTiedOut ? "FFD1FAE5" : "FFFEE2E2" },
    };

    const buffer = await workbook.xlsx.writeBuffer();
    return {
      success: true,
      base64: Buffer.from(buffer).toString("base64"),
      filename: `Balance_Sheet_${school.name.replace(/\s+/g, "_")}_${timestamp}.xlsx`,
    };
  }

  return { success: false, message: "Invalid report type specified" };
}

export async function exportConcessionSummaryXlsxForActor(
  academicYearId?: string | null,
): Promise<{ success: boolean; base64?: string; filename?: string; message?: string }> {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"] as const);
  const school = await requireSchool(ctx);

  const report = await generateConcessionSummaryReport(school.id, academicYearId);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "SchoolMitra Financial Engine";
  workbook.created = new Date();

  const timestamp = new Date().toISOString().split("T")[0];
  const sheet = workbook.addWorksheet("Concession & Waiver Summary");

  sheet.mergeCells("A1:I1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = `${report.schoolName.toUpperCase()} — CONCESSION & WAIVER SUMMARY REPORT`;
  titleCell.font = { name: "Arial", size: 14, bold: true, color: { argb: "FFFFFFFF" } };
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4F46E5" } };
  titleCell.alignment = { horizontal: "center", vertical: "middle" };
  sheet.getRow(1).height = 32;

  sheet.mergeCells("A2:I2");
  const subCell = sheet.getCell("A2");
  subCell.value = `Academic Session: ${report.academicYearName} | Generated: ${new Date(report.generatedAt).toLocaleString("en-IN")} | Source: Authoritative Fee Ledger`;
  subCell.font = { name: "Arial", size: 10, italic: true };
  subCell.alignment = { horizontal: "center", vertical: "middle" };
  sheet.getRow(2).height = 20;

  sheet.mergeCells("A4:C4");
  sheet.getCell("A4").value = "SUMMARY METRICS";
  sheet.getCell("A4").font = { bold: true, size: 11 };

  sheet.getRow(5).values = [
    "Gross Tuition Billed:",
    `₹${report.totalGross.toLocaleString("en-IN")}`,
  ];
  sheet.getRow(6).values = [
    "Total Concessions & Waivers:",
    `₹${report.totalConcessions.toLocaleString("en-IN")}`,
  ];
  sheet.getRow(7).values = [
    "Net Realized Revenue:",
    `₹${report.totalNetRealized.toLocaleString("en-IN")}`,
  ];
  sheet.getRow(8).values = ["Total Beneficiary Students:", report.totalBeneficiaries];
  sheet.getRow(9).values = [
    "Revenue Realization Rate:",
    `${report.overallRealizationRate.toFixed(1)}%`,
  ];

  const tableHeaderRowNum = 11;
  sheet.getRow(tableHeaderRowNum).values = [
    "Policy Name",
    "Type",
    "Academic Term",
    "Class / Standard",
    "Beneficiaries",
    "Gross Billed (₹)",
    "Concession Granted (₹)",
    "Net Realized (₹)",
    "Realization %",
  ];

  const headerRow = sheet.getRow(tableHeaderRowNum);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF374151" } };
  headerRow.height = 25;

  sheet.columns = [
    { key: "policyName", width: 32 },
    { key: "concessionType", width: 16 },
    { key: "term", width: 16 },
    { key: "className", width: 22 },
    { key: "studentCount", width: 15, style: { alignment: { horizontal: "right" } } },
    { key: "grossAmount", width: 20, style: { numFmt: "₹#,##0.00" } },
    { key: "concessionAmount", width: 22, style: { numFmt: "₹#,##0.00" } },
    { key: "netRealized", width: 20, style: { numFmt: "₹#,##0.00" } },
    { key: "realizationRate", width: 16, style: { numFmt: "0.0%" } },
  ];

  let currentRowNum = tableHeaderRowNum + 1;
  for (const r of report.rows) {
    const row = sheet.getRow(currentRowNum);
    row.values = [
      r.policyName,
      r.concessionType,
      r.term,
      r.className,
      r.studentCount,
      r.grossAmount,
      r.concessionAmount,
      r.netRealized,
      r.realizationRate / 100,
    ];
    currentRowNum++;
  }

  const totalsRow = sheet.getRow(currentRowNum);
  totalsRow.values = [
    "TOTAL",
    "ALL POLICIES",
    "-",
    "ALL CLASSES",
    report.totalBeneficiaries,
    report.totalGross,
    report.totalConcessions,
    report.totalNetRealized,
    report.overallRealizationRate / 100,
  ];
  totalsRow.font = { bold: true };
  totalsRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
  totalsRow.height = 22;
  currentRowNum += 2;

  sheet.getCell(`A${currentRowNum}`).value = "POLICY-WISE REVENUE FOREGONE BREAKDOWN";
  sheet.getCell(`A${currentRowNum}`).font = { bold: true, size: 11 };
  currentRowNum++;

  sheet.getRow(currentRowNum).values = [
    "Policy Name",
    "Type",
    "Concession Amount (₹)",
    "Students",
    "Share of Concessions (%)",
  ];
  const pHeaderRow = sheet.getRow(currentRowNum);
  pHeaderRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  pHeaderRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4B5563" } };
  currentRowNum++;

  for (const pb of report.policyBreakdown) {
    sheet.getRow(currentRowNum).values = [
      pb.policyName,
      pb.concessionType,
      pb.concessionAmount,
      pb.studentCount,
      pb.percentageOfTotal / 100,
    ];
    currentRowNum++;
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const safeSchoolName = school.name.replace(/[^a-zA-Z0-9]/g, "_");

  return {
    success: true,
    base64: Buffer.from(buffer).toString("base64"),
    filename: `Concession_Summary_${safeSchoolName}_${report.academicYearName.replace(/[^a-zA-Z0-9]/g, "_")}_${timestamp}.xlsx`,
  };
}
