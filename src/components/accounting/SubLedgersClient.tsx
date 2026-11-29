"use client";

import React, { useState } from "react";
import Link from "next/link";
import { Download, Printer } from "lucide-react";
import type { SubLedgerPartyRow } from "@schoolmitra/backend/lib/subLedgerService";
import { cn } from "@/lib/utils";

interface Props {
  basePath?: string;
  asOfDate: string;
  debtors: SubLedgerPartyRow[];
  rteReceivables: SubLedgerPartyRow[];
  creditors: SubLedgerPartyRow[];
}

export function SubLedgersClient({
  basePath = "/school/accounting",
  asOfDate,
  debtors,
  rteReceivables,
  creditors,
}: Props) {
  const [tab, setTab] = useState<"DEBTORS" | "RTE" | "CREDITORS">("DEBTORS");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const activeList =
    tab === "DEBTORS" ? debtors : tab === "RTE" ? rteReceivables : creditors;

  const showActionCol = tab === "DEBTORS" || tab === "CREDITORS";

  return (
    <div className="space-y-6">
      <div className="bg-card border border-border/40 rounded-2xl p-6 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Track Parties &amp; Outstanding Aging
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Sundry Debtors (Students), State RTE Receivables, and Sundry Creditors (Vendors) as of{" "}
            <span className="font-mono font-medium text-foreground">{asOfDate}</span>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print</span>
          </button>
          <a
            href={`/api/accounting/export?report=sub-ledgers&format=csv&endDate=${asOfDate}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </a>
          <a
            href={`/api/accounting/export?report=sub-ledgers&format=xlsx&endDate=${asOfDate}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>XLSX</span>
          </a>
        </div>
      </div>

      {/* Apple Segmented Control */}
      <div className="inline-flex p-1 rounded-2xl bg-muted/40 border border-border/40 gap-1">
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
            className={cn(
              "px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all",
              tab === key
                ? "bg-card text-[#00875A] dark:text-[#63E6BE] shadow-sm border border-border/40"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="bg-card rounded-2xl border border-border/40 shadow-sm overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-muted/40 text-muted-foreground border-b border-border/40 text-xs uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3 font-semibold">Party</th>
              <th className="px-4 py-3 font-semibold text-right">0–30d</th>
              <th className="px-4 py-3 font-semibold text-right">31–60d</th>
              <th className="px-4 py-3 font-semibold text-right">61–90d</th>
              <th className="px-4 py-3 font-semibold text-right">90+d</th>
              <th className="px-4 py-3 font-semibold text-right">Total</th>
              {showActionCol && (
                <th className="px-4 py-3 font-semibold text-right">Action</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {activeList.length === 0 ? (
              <tr>
                <td
                  colSpan={showActionCol ? 7 : 6}
                  className="px-4 py-10 text-center text-muted-foreground"
                >
                  No outstanding items in this sub-ledger.
                </td>
              </tr>
            ) : (
              activeList.map((p) => (
                <React.Fragment key={p.partyId}>
                  <tr
                    onClick={() =>
                      setExpandedId(expandedId === p.partyId ? null : p.partyId)
                    }
                    className="cursor-pointer hover:bg-muted/30 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <div className="font-semibold text-foreground">{p.partyLabel}</div>
                      <div className="text-xs text-muted-foreground font-mono">
                        {p.referenceCode}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                      ₹{p.bucket0_30}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                      ₹{p.bucket31_60}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                      ₹{p.bucket61_90}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums text-foreground">
                      ₹{p.bucket90Plus}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-foreground">
                      ₹{p.totalOutstanding}
                    </td>
                    {showActionCol && (
                      <td
                        className="px-4 py-3 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {tab === "DEBTORS" ? (
                          <Link
                            href={`/school/collect-fees?studentId=${encodeURIComponent(p.partyId)}` as any}
                            className="inline-flex items-center px-3 py-1.5 rounded-xl bg-[#248A3D] hover:bg-[#1f7232] text-white text-xs font-semibold transition"
                          >
                            Collect
                          </Link>
                        ) : (
                          p.partyId !== "GENERAL_VENDOR" && (
                            <Link
                              href={`${basePath}/vouchers?new=PAYMENT&partyType=VENDOR&partyId=${encodeURIComponent(p.partyId)}` as any}
                              className="inline-flex items-center px-3 py-1.5 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition"
                            >
                              Pay (F5)
                            </Link>
                          )
                        )}
                      </td>
                    )}
                  </tr>
                  {expandedId === p.partyId && (
                    <tr key={`${p.partyId}-items`} className="bg-muted/20">
                      <td colSpan={showActionCol ? 7 : 6} className="px-6 py-3.5">
                        <div className="text-xs font-semibold text-foreground mb-2">
                          Bill-Wise Document Drill-Down
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                          {p.items.map((it) => (
                            <div
                              key={it.documentId}
                              className="p-2.5 rounded-xl bg-card border border-border/40 text-xs flex items-center justify-between gap-2"
                            >
                              <span className="text-muted-foreground">
                                <span className="font-mono font-semibold text-foreground">
                                  {it.documentNumber}
                                </span>{" "}
                                ({it.dueDate}, {it.ageDays}d)
                              </span>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-mono tabular-nums font-semibold text-foreground">
                                  ₹{it.amount}
                                </span>
                                {tab === "DEBTORS" && (
                                  <Link
                                    href={`/school/collect-fees?studentId=${encodeURIComponent(p.partyId)}&invoiceId=${encodeURIComponent(it.documentId)}` as any}
                                    className="px-2.5 py-1 rounded-lg bg-[#248A3D] hover:bg-[#1f7232] text-white text-[11px] font-semibold"
                                  >
                                    Collect
                                  </Link>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
