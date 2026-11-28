"use client";

import type { LedgerStatementLine } from "@schoolmitra/backend/lib/ledgerStatementService";

interface Props {
  account: {
    id: string;
    code: string;
    name: string;
    type: string;
    normalSide: "DEBIT" | "CREDIT";
  };
  startDate: string;
  endDate: string;
  openingBalance: string;
  periodDebits: string;
  periodCredits: string;
  closingBalance: string;
  lines: LedgerStatementLine[];
}

export function LedgerStatementClient({
  account,
  startDate,
  endDate,
  openingBalance,
  periodDebits,
  periodCredits,
  closingBalance,
  lines,
}: Props) {
  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">View account ledger</h1>
          <p className="text-sm text-slate-600">
            {account.code} — {account.name} ({account.type}, {account.normalSide}-normal) •{" "}
            {startDate} to {endDate}
          </p>
        </div>
        <div className="flex gap-2">
          <a
            href={`/api/accounting/export?report=ledger&format=csv&accountId=${account.id}&startDate=${startDate}&endDate=${endDate}`}
            className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
          >
            Export CSV
          </a>
          <a
            href={`/api/accounting/export?report=ledger&format=xlsx&accountId=${account.id}&startDate=${startDate}&endDate=${endDate}`}
            className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium"
          >
            Export XLSX
          </a>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          ["Opening Balance", openingBalance],
          ["Period Debits", periodDebits],
          ["Period Credits", periodCredits],
          ["Closing Balance", closingBalance],
        ].map(([label, val]) => (
          <div key={label} className="bg-white p-4 rounded-xl border border-slate-200">
            <div className="text-xs text-slate-500">{label}</div>
            <div className="text-lg font-bold text-slate-900">
              ₹{Number(val).toLocaleString("en-IN")}
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-medium">Date</th>
              <th className="px-4 py-3 font-medium">Ref</th>
              <th className="px-4 py-3 font-medium">Description</th>
              <th className="px-4 py-3 font-medium text-right">Debit</th>
              <th className="px-4 py-3 font-medium text-right">Credit</th>
              <th className="px-4 py-3 font-medium text-right">Balance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lines.map((l) => (
              <tr key={l.id}>
                <td className="px-4 py-2.5 text-slate-700">{l.date}</td>
                <td className="px-4 py-2.5 font-mono text-xs">
                  {l.voucherNumber || l.transactionNumber}
                </td>
                <td className="px-4 py-2.5 text-slate-800">{l.description}</td>
                <td className="px-4 py-2.5 text-right font-mono">₹{l.debitAmount}</td>
                <td className="px-4 py-2.5 text-right font-mono">₹{l.creditAmount}</td>
                <td className="px-4 py-2.5 text-right font-mono font-semibold">
                  ₹{l.runningBalance}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
