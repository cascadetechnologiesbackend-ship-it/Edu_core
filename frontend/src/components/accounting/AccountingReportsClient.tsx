"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Download, FileSpreadsheet, Landmark } from "lucide-react";

interface Props {
  basePath: string;
  userRole?: string | undefined;
  schoolName?: string | undefined;
  startDate: string;
  endDate: string;
  trialBalance: { totalDebits: number; totalCredits: number; isBalanced: boolean };
  incomeExp: { totalIncome: number; totalExpenditure: number; netSurplus: number };
  balanceSheet: { totalAssets: number; totalLiabilitiesAndEquity: number; isTiedOut: boolean };
  receiptsPayments?: {
    openingTotal: string;
    totalReceipts: string;
    totalPayments: string;
    closingTotal: string;
    isTiedOut: boolean;
  } | undefined;
  concessions?: { totalConcessions: number; overallRealizationRate: number } | null | undefined;
  gst: { totalTaxable: string; totalTax: string };
  tds: {
    totalGross: string;
    totalTdsPayable: string;
    totalTdsRemitted?: string | undefined;
    netTdsPayableBalance?: string | undefined;
  };
  cashFlow: { totalInflow: string; totalOutflow: string; netCashFlow: string };
  budgetVariance: { totalBudget: string; totalActual: string; totalVariance: string };
}

export function AccountingReportsClient({
  basePath,
  userRole = "SCHOOL_ADMIN",
  schoolName,
  startDate: initStart,
  endDate: initEnd,
  trialBalance,
  incomeExp,
  balanceSheet,
  receiptsPayments,
  concessions,
  gst,
  tds,
  cashFlow,
  budgetVariance,
}: Props) {
  const router = useRouter();
  const [startDate, setStartDate] = useState(initStart);
  const [endDate, setEndDate] = useState(initEnd);

  const canViewAdminStatements = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(
    userRole,
  );

  const cards = [
    {
      key: "trial-balance",
      title: "Trial Balance",
      description: "Ledger arithmetic proof across Assets, Liabilities, Revenue, Expenses & Equity.",
      summary: `Dr ₹${trialBalance.totalDebits.toLocaleString("en-IN")} | Cr ₹${trialBalance.totalCredits.toLocaleString("en-IN")}`,
      badge: trialBalance.isBalanced ? "Balanced" : "Variance",
      detailHref: canViewAdminStatements ? "/school/accounting/reports/trial-balance" : null,
      exportKey: "trial-balance",
    },
    {
      key: "income-expenditure",
      title: "Income & Expenditure",
      description: "Operating surplus/deficit across fee collections and approved expenditure.",
      summary: `Income ₹${incomeExp.totalIncome.toLocaleString("en-IN")} | Expense ₹${incomeExp.totalExpenditure.toLocaleString("en-IN")}`,
      badge: `Surplus ₹${incomeExp.netSurplus.toLocaleString("en-IN")}`,
      detailHref: canViewAdminStatements ? "/school/accounting/reports/income-expenditure" : null,
      exportKey: "income-expenditure",
    },
    {
      key: "balance-sheet",
      title: "Balance Sheet",
      description: "Position statement comparing Institutional Assets vs Liabilities + Capital Reserves.",
      summary: `Assets ₹${balanceSheet.totalAssets.toLocaleString("en-IN")} | L+E ₹${balanceSheet.totalLiabilitiesAndEquity.toLocaleString("en-IN")}`,
      badge: balanceSheet.isTiedOut ? "Tied Out" : "Check",
      detailHref: canViewAdminStatements ? "/school/accounting/reports/balance-sheet" : null,
      exportKey: "balance-sheet",
    },
    {
      key: "receipts-payments",
      title: "Receipts & Payments Account",
      description: "CBSE / Trust cash-and-bank summary: Opening + Receipts = Payments + Closing.",
      summary: receiptsPayments
        ? `Receipts ₹${Number(receiptsPayments.totalReceipts).toLocaleString("en-IN")} | Closing ₹${Number(receiptsPayments.closingTotal).toLocaleString("en-IN")}`
        : "Cash & Bank Movement Summary",
      badge: receiptsPayments?.isTiedOut === false ? "Check" : "Cash+Bank Tied",
      detailHref: `${basePath}/reports/receipts-payments`,
      exportKey: "receipts-payments",
    },
    {
      key: "concessions",
      title: "Concessions & Waivers",
      description: "Revenue foregone matrix across Staff-Ward, Sibling, RTE & Scholarship policies.",
      summary: concessions
        ? `Foregone ₹${concessions.totalConcessions.toLocaleString("en-IN")} | Realization ${concessions.overallRealizationRate.toFixed(1)}%`
        : "Policy-wise waiver utilization summary",
      badge: "Policy Audit",
      detailHref: "/school/accounting/reports/concessions",
      exportKey: null,
    },
    {
      key: "gst",
      title: "GST Summary (GSTR)",
      description: "Rate-slab breakdown of taxable value, CGST and SGST from posted vouchers.",
      summary: `Taxable ₹${Number(gst.totalTaxable).toLocaleString("en-IN")} | Tax ₹${Number(gst.totalTax).toLocaleString("en-IN")}`,
      badge: "Statutory",
      detailHref: null,
      exportKey: "gst",
    },
    {
      key: "tds",
      title: "TDS Payable Register",
      description: "Section 192/194C/194J tax deducted at source vs challan remittance balance.",
      summary: `Deducted ₹${Number(tds.totalTdsPayable).toLocaleString("en-IN")}${tds.netTdsPayableBalance ? ` | Net Due ₹${Number(tds.netTdsPayableBalance).toLocaleString("en-IN")}` : ""}`,
      badge: "COA 2400",
      detailHref: null,
      exportKey: "tds",
    },
    {
      key: "cash-flow",
      title: "Monthly Cash Flow",
      description: "Month-by-month liquidity inflow vs outflow across Cash & Bank accounts.",
      summary: `In ₹${Number(cashFlow.totalInflow).toLocaleString("en-IN")} | Out ₹${Number(cashFlow.totalOutflow).toLocaleString("en-IN")}`,
      badge: `Net ₹${Number(cashFlow.netCashFlow).toLocaleString("en-IN")}`,
      detailHref: null,
      exportKey: "cash-flow",
    },
    {
      key: "budget",
      title: "Budget vs Actual",
      description: "Allocated annual ledger ceiling vs actual expenditure utilization.",
      summary: `Budget ₹${Number(budgetVariance.totalBudget).toLocaleString("en-IN")} | Actual ₹${Number(budgetVariance.totalActual).toLocaleString("en-IN")}`,
      badge: `Var ₹${Number(budgetVariance.totalVariance).toLocaleString("en-IN")}`,
      detailHref: `${basePath}/budgets`,
      exportKey: "budget",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card p-6 rounded-2xl border border-border/40 shadow-xs">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] border border-emerald-500/20">
            <FileSpreadsheet className="w-3.5 h-3.5" /> GAAP & CBSE Statutory Statements
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Financial Statements & Statutory Reports
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            {schoolName ? `${schoolName} • ` : ""}Ledger-tied Trial Balance, Income & Expenditure, Balance Sheet, Receipts & Payments, GST/TDS & Tally XML.
          </p>
        </div>

        <a
          href={`/api/accounting/export?report=tally&format=tally&startDate=${startDate}&endDate=${endDate}`}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition shadow-xs"
        >
          <Landmark className="w-4 h-4" />
          Export Tally XML
        </a>
      </div>

      {/* Period Selector */}
      <div className="flex flex-wrap items-center gap-3 bg-card p-4 rounded-2xl border border-border/40">
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="px-3 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-mono text-foreground"
        />
        <span className="text-xs text-muted-foreground">to</span>
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          className="px-3 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-mono text-foreground"
        />
        <button
          type="button"
          onClick={() =>
            router.push(`${basePath}/reports?startDate=${startDate}&endDate=${endDate}` as any)
          }
          className="px-4 py-1.5 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition cursor-pointer"
        >
          Refresh Period
        </button>
      </div>

      {/* 9-Report Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((c) => (
          <div
            key={c.key}
            className="bg-card rounded-2xl border border-border/40 p-5 shadow-xs flex flex-col justify-between space-y-4"
          >
            <div className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <h2 className="text-sm font-bold text-foreground">{c.title}</h2>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] shrink-0">
                  {c.badge}
                </span>
              </div>
              <p className="text-xs text-muted-foreground">{c.description}</p>
              <div className="text-xs font-mono tabular-nums font-semibold text-foreground pt-1">
                {c.summary}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border/40">
              {c.exportKey ? (
                <div className="flex gap-1.5">
                  <a
                    href={`/api/accounting/export?report=${c.exportKey}&format=csv&startDate=${startDate}&endDate=${endDate}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-border/60 bg-background hover:bg-muted/60 text-[11px] font-semibold text-foreground transition"
                  >
                    <Download className="w-3 h-3" />
                    CSV
                  </a>
                  <a
                    href={`/api/accounting/export?report=${c.exportKey}&format=xlsx&startDate=${startDate}&endDate=${endDate}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#00875A] hover:bg-[#00734D] text-white text-[11px] font-semibold transition"
                  >
                    <Download className="w-3 h-3" />
                    XLSX
                  </a>
                </div>
              ) : (
                <span className="text-[11px] text-muted-foreground">Interactive Report</span>
              )}

              {c.detailHref && (
                <Link
                  href={`${c.detailHref}?startDate=${startDate}&endDate=${endDate}` as any}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#00875A] dark:text-[#63E6BE] hover:underline"
                >
                  Open Statement
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
