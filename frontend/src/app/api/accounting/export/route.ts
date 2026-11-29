import { NextResponse } from "next/server";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { withTenant } from "@/db";
import { academicYears, chartOfAccounts, costCentres, schools, vouchers } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { getDayBook } from "@schoolmitra/backend/lib/dayBookService";
import { getAccountLedgerStatement } from "@schoolmitra/backend/lib/ledgerStatementService";
import { getSubLedgerReport } from "@schoolmitra/backend/lib/subLedgerService";
import { getBrsReport } from "@schoolmitra/backend/lib/bankReconciliationService";
import {
  generateTrialBalanceReport,
  generateIncomeExpenditureReport,
  generateBalanceSheetReport,
  generateReceiptsAndPaymentsReport,
  generateBudgetVsActualReport,
  generateGstSummaryReport,
  generateTdsPayableReport,
  generateCashFlowReport,
} from "@schoolmitra/backend/lib/financialReportsEngine";
import {
  exportRowsToCsv,
  exportRowsToXlsx,
  generateTallyXml,
} from "@schoolmitra/backend/lib/exportService";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
      "ACCOUNTANT",
    ] as const);
    const school = await requireSchool(ctx);
    const { searchParams } = new URL(req.url);
    const report = searchParams.get("report") || "day-book";
    const format = (searchParams.get("format") || "csv").toLowerCase();
    const startDate = searchParams.get("startDate") || "2026-04-01";
    const endDate =
      searchParams.get("endDate") || new Date().toISOString().slice(0, 10);
    const accountId = searchParams.get("accountId") || "";
    const bankAccountId = searchParams.get("bankAccountId") || "";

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

      return new NextResponse(tallyData, {
        headers: {
          "Content-Type": "application/xml; charset=utf-8",
          "Content-Disposition": `attachment; filename="tally-export-${startDate}-${endDate}.xml"`,
        },
      });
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
      headers = ["Code", "Account Head", "Type", "Budget Allocated", "Actual Spent", "Variance", "Utilization %"];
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

    if (format === "xlsx") {
      const buf = await exportRowsToXlsx(title, filterSummary, headers, rows);
      return new NextResponse(new Uint8Array(buf), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${report}-${endDate}.xlsx"`,
        },
      });
    }

    const csv = exportRowsToCsv(title, filterSummary, headers, rows);
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${report}-${endDate}.csv"`,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Export failed" },
      { status: 400 },
    );
  }
}
