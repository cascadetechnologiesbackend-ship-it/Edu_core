"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

interface Props {
  basePath: string;
  startDate: string;
  endDate: string;
  trialBalance: { totalDebits: number; totalCredits: number; isBalanced: boolean };
  incomeExp: { totalIncome: number; totalExpenditure: number; netSurplus: number };
  balanceSheet: { totalAssets: number; totalLiabilitiesAndEquity: number; isTiedOut: boolean };
  gst: { totalTaxable: string; totalTax: string };
  tds: { totalGross: string; totalTdsPayable: string };
  cashFlow: { totalInflow: string; totalOutflow: string; netCashFlow: string };
  budgetVariance: { totalBudget: string; totalActual: string; totalVariance: string };
}

export function AccountingReportsClient({
  basePath,
  startDate: initStart,
  endDate: initEnd,
  trialBalance,
  incomeExp,
  balanceSheet,
  gst,
  tds,
  cashFlow,
  budgetVariance,
}: Props) {
  const router = useRouter();
  const [startDate, setStartDate] = useState(initStart);
  const [endDate, setEndDate] = useState(initEnd);

  const cards = [
    {
      key: "trial-balance",
      title: "Trial Balance",
      summary: `Dr ₹${trialBalance.totalDebits.toLocaleString("en-IN")} | Cr ₹${trialBalance.totalCredits.toLocaleString("en-IN")}`,
      badge: trialBalance.isBalanced ? "Balanced" : "Variance",
    },
    {
      key: "income-expenditure",
      title: "Income & Expenditure",
      summary: `Income ₹${incomeExp.totalIncome.toLocaleString("en-IN")} | Expense ₹${incomeExp.totalExpenditure.toLocaleString("en-IN")}`,
      badge: `Surplus ₹${incomeExp.netSurplus.toLocaleString("en-IN")}`,
    },
    {
      key: "balance-sheet",
      title: "Balance Sheet",
      summary: `Assets ₹${balanceSheet.totalAssets.toLocaleString("en-IN")} | L+E ₹${balanceSheet.totalLiabilitiesAndEquity.toLocaleString("en-IN")}`,
      badge: balanceSheet.isTiedOut ? "Tied Out" : "Check",
    },
    {
      key: "gst",
      title: "GST Summary",
      summary: `Taxable ₹${gst.totalTaxable} | Tax ₹${gst.totalTax}`,
      badge: "Period",
    },
    {
      key: "tds",
      title: "TDS Payable",
      summary: `Gross ₹${tds.totalGross} | TDS ₹${tds.totalTdsPayable}`,
      badge: "Statutory",
    },
    {
      key: "cash-flow",
      title: "Cash Flow",
      summary: `In ₹${cashFlow.totalInflow} | Out ₹${cashFlow.totalOutflow}`,
      badge: `Net ₹${cashFlow.netCashFlow}`,
    },
    {
      key: "budget",
      title: "Budget vs Actual",
      summary: `Budget ₹${budgetVariance.totalBudget} | Actual ₹${budgetVariance.totalActual}`,
      badge: `Var ₹${budgetVariance.totalVariance}`,
    },
  ];

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Generate financial reports
          </h1>
          <p className="text-sm text-slate-600">
            Ledger-tied GAAP statements, statutory GST/TDS, cash flow, budget variance, and Tally XML.
          </p>
        </div>
        <a
          href={`/api/accounting/export?report=tally&format=tally&startDate=${startDate}&endDate=${endDate}`}
          className="px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800"
        >
          Export Tally XML
        </a>
      </div>

      <div className="flex items-center gap-2 bg-white p-4 rounded-xl border border-slate-200">
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
        />
        <span className="text-sm text-slate-500">to</span>
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
        />
        <button
          type="button"
          onClick={() =>
            router.push(`${basePath}/reports?startDate=${startDate}&endDate=${endDate}`)
          }
          className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-sm font-medium"
        >
          Refresh Reports
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {cards.map((c) => (
          <div
            key={c.key}
            className="bg-white rounded-xl border border-slate-200 p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-slate-900">{c.title}</h2>
              <span className="px-2 py-0.5 rounded-full text-xs bg-indigo-50 text-indigo-700 font-medium">
                {c.badge}
              </span>
            </div>
            <div className="text-sm text-slate-600">{c.summary}</div>
            {c.key !== "budget" && (
              <div className="flex gap-2 pt-1">
                <a
                  href={`/api/accounting/export?report=${c.key}&format=csv&startDate=${startDate}&endDate=${endDate}`}
                  className="px-3 py-1 rounded border border-slate-300 text-xs font-medium text-slate-700"
                >
                  CSV
                </a>
                <a
                  href={`/api/accounting/export?report=${c.key}&format=xlsx&startDate=${startDate}&endDate=${endDate}`}
                  className="px-3 py-1 rounded bg-indigo-600 text-white text-xs font-medium"
                >
                  XLSX
                </a>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
