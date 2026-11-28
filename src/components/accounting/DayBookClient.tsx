"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DayBookRow } from "@schoolmitra/backend/lib/dayBookService";

interface Props {
  basePath: string;
  startDate: string;
  endDate: string;
  rows: DayBookRow[];
  totalDebits: string;
  totalCredits: string;
  isBalanced: boolean;
}

export function DayBookClient({
  basePath,
  startDate: initStart,
  endDate: initEnd,
  rows,
  totalDebits,
  totalCredits,
  isBalanced,
}: Props) {
  const router = useRouter();
  const [startDate, setStartDate] = useState(initStart);
  const [endDate, setEndDate] = useState(initEnd);

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Review the day book</h1>
          <p className="text-sm text-slate-600">
            Chronological double-entry ledger register with running totals.
          </p>
        </div>
        <div className="flex gap-2">
          <a
            href={`/api/accounting/export?report=day-book&format=csv&startDate=${startDate}&endDate=${endDate}`}
            className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Export CSV
          </a>
          <a
            href={`/api/accounting/export?report=day-book&format=xlsx&startDate=${startDate}&endDate=${endDate}`}
            className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700"
          >
            Export XLSX
          </a>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 bg-white p-4 rounded-xl border border-slate-200">
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
          />
          <span className="text-slate-500 text-sm">to</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="px-3 py-1.5 rounded-lg border border-slate-300 text-sm"
          />
          <button
            type="button"
            onClick={() =>
              router.push(`${basePath}/day-book?startDate=${startDate}&endDate=${endDate}`)
            }
            className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-sm font-medium"
          >
            Apply
          </button>
        </div>
        <div className="text-sm font-semibold text-slate-800">
          Dr ₹{Number(totalDebits).toLocaleString("en-IN")} | Cr ₹
          {Number(totalCredits).toLocaleString("en-IN")}{" "}
          <span className={isBalanced ? "text-emerald-700" : "text-rose-700"}>
            ({isBalanced ? "Balanced" : "Variance"})
          </span>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-medium">Date</th>
              <th className="px-4 py-3 font-medium">Voucher / Ref</th>
              <th className="px-4 py-3 font-medium">Account</th>
              <th className="px-4 py-3 font-medium">Narration</th>
              <th className="px-4 py-3 font-medium text-right">Debit</th>
              <th className="px-4 py-3 font-medium text-right">Credit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r, i) => (
              <tr key={`${r.ledgerTransactionId}-${r.side}-${i}`}>
                <td className="px-4 py-2.5 text-slate-700">{r.transactionDate}</td>
                <td className="px-4 py-2.5 font-mono text-xs">
                  {r.voucherNumber || r.transactionNumber}
                </td>
                <td className="px-4 py-2.5">
                  {r.accountId ? (
                    <Link
                      href={`${basePath}/ledgers/${r.accountId}`}
                      className="text-indigo-600 hover:underline"
                    >
                      {r.accountCode} — {r.accountName}
                    </Link>
                  ) : (
                    <span>{r.accountName}</span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-slate-700">{r.narration}</td>
                <td className="px-4 py-2.5 text-right font-mono">
                  {Number(r.debitAmount) > 0 ? `₹${r.debitAmount}` : "—"}
                </td>
                <td className="px-4 py-2.5 text-right font-mono">
                  {Number(r.creditAmount) > 0 ? `₹${r.creditAmount}` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
