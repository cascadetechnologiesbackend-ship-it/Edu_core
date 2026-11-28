"use client";

import { useState } from "react";
import type { SubLedgerPartyRow } from "@schoolmitra/backend/lib/subLedgerService";

interface Props {
  asOfDate: string;
  debtors: SubLedgerPartyRow[];
  rteReceivables: SubLedgerPartyRow[];
  creditors: SubLedgerPartyRow[];
}

export function SubLedgersClient({
  asOfDate,
  debtors,
  rteReceivables,
  creditors,
}: Props) {
  const [tab, setTab] = useState<"DEBTORS" | "RTE" | "CREDITORS">("DEBTORS");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const activeList =
    tab === "DEBTORS" ? debtors : tab === "RTE" ? rteReceivables : creditors;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">
            Track parties and outstanding
          </h1>
          <p className="text-sm text-slate-600">
            Aging analysis (0–30, 31–60, 61–90, 90+ days) as of {asOfDate}.
          </p>
        </div>
        <div className="flex gap-2">
          <a
            href={`/api/accounting/export?report=sub-ledgers&format=csv&endDate=${asOfDate}`}
            className="px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium text-slate-700"
          >
            Export CSV
          </a>
          <a
            href={`/api/accounting/export?report=sub-ledgers&format=xlsx&endDate=${asOfDate}`}
            className="px-3 py-2 rounded-lg bg-indigo-600 text-white text-sm font-medium"
          >
            Export XLSX
          </a>
        </div>
      </div>

      <div className="flex gap-2">
        {(
          [
            ["DEBTORS", `Debtors (${debtors.length})`],
            ["RTE", `RTE Receivables (${rteReceivables.length})`],
            ["CREDITORS", `Creditors (${creditors.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium ${
              tab === key
                ? "bg-indigo-600 text-white"
                : "bg-white border border-slate-300 text-slate-700"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3 font-medium">Party</th>
              <th className="px-4 py-3 font-medium text-right">0–30</th>
              <th className="px-4 py-3 font-medium text-right">31–60</th>
              <th className="px-4 py-3 font-medium text-right">61–90</th>
              <th className="px-4 py-3 font-medium text-right">90+</th>
              <th className="px-4 py-3 font-medium text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {activeList.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  No outstanding items in this sub-ledger.
                </td>
              </tr>
            ) : (
              activeList.map((p) => (
                <>
                  <tr
                    key={p.partyId}
                    onClick={() =>
                      setExpandedId(expandedId === p.partyId ? null : p.partyId)
                    }
                    className="cursor-pointer hover:bg-slate-50"
                  >
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{p.partyLabel}</div>
                      <div className="text-xs text-slate-500">{p.referenceCode}</div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono">₹{p.bucket0_30}</td>
                    <td className="px-4 py-3 text-right font-mono">₹{p.bucket31_60}</td>
                    <td className="px-4 py-3 text-right font-mono">₹{p.bucket61_90}</td>
                    <td className="px-4 py-3 text-right font-mono">₹{p.bucket90Plus}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold">
                      ₹{p.totalOutstanding}
                    </td>
                  </tr>
                  {expandedId === p.partyId && (
                    <tr key={`${p.partyId}-items`} className="bg-slate-50">
                      <td colSpan={6} className="px-6 py-3">
                        <div className="text-xs font-semibold text-slate-700 mb-1">
                          Document Drill-Down
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                          {p.items.map((it) => (
                            <div
                              key={it.documentId}
                              className="p-2 rounded bg-white border border-slate-200 text-xs flex justify-between"
                            >
                              <span>
                                {it.documentNumber} ({it.dueDate}, {it.ageDays}d)
                              </span>
                              <span className="font-mono font-semibold">₹{it.amount}</span>
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
