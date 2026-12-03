"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, CheckCircle2, Download, Printer } from "lucide-react";
import type { ReceiptsAndPaymentsReport } from "@schoolmitra/backend/lib/financialReportsEngine";
import { cn } from "@/lib/utils";

interface Props {
  basePath: string;
  schoolName: string;
  report: ReceiptsAndPaymentsReport;
}

export function ReceiptsPaymentsClient({ basePath, schoolName, report }: Props) {
  const router = useRouter();
  const [startDate, setStartDate] = useState(report.startDate);
  const [endDate, setEndDate] = useState(report.endDate);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card p-6 rounded-2xl border border-border/40 shadow-xs print:border-0 print:shadow-none">
        <div>
          <Link
            href={`${basePath}/reports` as any}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#00875A] dark:text-[#63E6BE] hover:underline print:hidden"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Financial Reports Hub
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-1.5">
            Receipts & Payments Account
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            {schoolName} • Cash & Bank summary for period {report.startDate} to {report.endDate}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <span
            className={cn(
              "inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-semibold border",
              report.isTiedOut
                ? "bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] border-emerald-500/20"
                : "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
            )}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {report.isTiedOut ? "Opening + Receipts = Payments + Closing" : "Tie-Out Variance"}
          </span>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <a
            href={`/api/accounting/export?report=receipts-payments&format=xlsx&startDate=${report.startDate}&endDate=${report.endDate}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </a>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 bg-card p-3.5 rounded-2xl border border-border/40 print:hidden">
        <input
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          className="px-3 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-mono"
        />
        <span className="text-xs text-muted-foreground">to</span>
        <input
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          className="px-3 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-mono"
        />
        <button
          type="button"
          onClick={() =>
            router.push(`${basePath}/reports/receipts-payments?startDate=${startDate}&endDate=${endDate}` as any)
          }
          className="px-3.5 py-1.5 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold cursor-pointer"
        >
          Apply Period
        </button>
      </div>

      {/* T-Account Side-by-Side Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Receipts (Dr) Side */}
        <div className="bg-card rounded-2xl border border-border/40 overflow-x-auto shadow-xs">
          <div className="px-4 py-3 bg-emerald-500/10 border-b border-border/40 flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#00875A] dark:text-[#63E6BE]">
              Dr • Receipts (Inflows & Opening Balance)
            </h2>
            <span className="text-xs font-mono tabular-nums font-bold">
              Total: ₹{Number(report.grandTotalReceiptSide).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </span>
          </div>
          <table className="w-full text-xs border-collapse">
            <tbody className="divide-y divide-border/40">
              <tr className="bg-muted/20 font-semibold">
                <td className="px-4 py-2.5">To Opening Cash-in-Hand Balance</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                  ₹{Number(report.openingCashBalance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-muted/20 font-semibold">
                <td className="px-4 py-2.5">To Opening Bank Balances</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                  ₹{Number(report.openingBankBalance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </td>
              </tr>
              {report.receiptRows.length === 0 ? (
                <tr>
                  <td colSpan={2} className="px-4 py-6 text-center text-muted-foreground">
                    No non-contra cash/bank receipts recorded in this period.
                  </td>
                </tr>
              ) : (
                report.receiptRows.map((row) => (
                  <tr key={row.accountId} className="hover:bg-muted/20">
                    <td className="px-4 py-2.5">
                      <span className="font-mono text-muted-foreground mr-1.5">{row.code}</span>
                      {row.name}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      ₹{Number(row.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot className="bg-muted/40 border-t border-border/60 font-bold">
              <tr>
                <td className="px-4 py-3">Grand Total (Opening + Period Receipts)</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">
                  ₹{Number(report.grandTotalReceiptSide).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Payments (Cr) Side */}
        <div className="bg-card rounded-2xl border border-border/40 overflow-x-auto shadow-xs">
          <div className="px-4 py-3 bg-rose-500/10 border-b border-border/40 flex items-center justify-between">
            <h2 className="text-xs font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
              Cr • Payments (Outflows & Closing Balance)
            </h2>
            <span className="text-xs font-mono tabular-nums font-bold">
              Total: ₹{Number(report.grandTotalPaymentSide).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </span>
          </div>
          <table className="w-full text-xs border-collapse">
            <tbody className="divide-y divide-border/40">
              {report.paymentRows.length === 0 ? (
                <tr>
                  <td colSpan={2} className="px-4 py-6 text-center text-muted-foreground">
                    No non-contra cash/bank payments recorded in this period.
                  </td>
                </tr>
              ) : (
                report.paymentRows.map((row) => (
                  <tr key={row.accountId} className="hover:bg-muted/20">
                    <td className="px-4 py-2.5">
                      <span className="font-mono text-muted-foreground mr-1.5">{row.code}</span>
                      {row.name}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                      ₹{Number(row.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))
              )}
              <tr className="bg-muted/20 font-semibold">
                <td className="px-4 py-2.5">By Closing Cash-in-Hand Balance</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                  ₹{Number(report.closingCashBalance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </td>
              </tr>
              <tr className="bg-muted/20 font-semibold">
                <td className="px-4 py-2.5">By Closing Bank Balances</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                  ₹{Number(report.closingBankBalance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </td>
              </tr>
            </tbody>
            <tfoot className="bg-muted/40 border-t border-border/60 font-bold">
              <tr>
                <td className="px-4 py-3">Grand Total (Period Payments + Closing)</td>
                <td className="px-4 py-3 text-right font-mono tabular-nums">
                  ₹{Number(report.grandTotalPaymentSide).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  );
}
