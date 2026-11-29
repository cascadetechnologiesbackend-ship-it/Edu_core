"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Calendar, Download, Printer } from "lucide-react";
import type { LedgerStatementLine } from "@schoolmitra/backend/lib/ledgerStatementService";

interface Props {
  basePath?: string;
  account: {
    id: string;
    code: string;
    name: string;
    type: string;
    subGroup?: string | null;
    gstApplicability?: string;
    hsnSacCode?: string | null;
    tdsSection?: string | null;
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
  basePath = "/school/accounting",
  account,
  startDate,
  endDate,
  openingBalance,
  periodDebits,
  periodCredits,
  closingBalance,
  lines,
}: Props) {
  const router = useRouter();
  const [from, setFrom] = useState(startDate);
  const [to, setTo] = useState(endDate);
  const fromInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setFrom(startDate);
    setTo(endDate);
  }, [startDate, endDate]);

  // Alt+F2 Tally Period Date shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key === "F2") {
        e.preventDefault();
        fromInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function applyRange(nextFrom: string, nextTo: string) {
    router.push(
      `${basePath}/ledgers/${account.id}?startDate=${encodeURIComponent(nextFrom)}&endDate=${encodeURIComponent(nextTo)}` as any,
    );
  }

  function applyPreset(preset: "CURRENT_FY" | "THIS_MONTH" | "LAST_30") {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    if (preset === "CURRENT_FY") {
      const fyStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
      applyRange(`${fyStart}-04-01`, today);
    } else if (preset === "THIS_MONTH") {
      applyRange(`${today.slice(0, 8)}01`, today);
    } else {
      const past = new Date(now.getTime() - 30 * 86400 * 1000).toISOString().slice(0, 10);
      applyRange(past, today);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-card border border-border/40 rounded-2xl p-6 shadow-sm flex flex-wrap items-start justify-between gap-4 print:border-none print:shadow-none">
        <div>
          <Link
            href={`${basePath}/ledgers` as any}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#00875A] dark:text-[#63E6BE] hover:underline mb-2 print:hidden"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>All Ledgers &amp; CoA</span>
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            {account.code} &mdash; {account.name}
          </h1>
          <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs text-muted-foreground">
            <span className="px-2 py-0.5 rounded-md bg-muted font-medium text-foreground">
              {account.subGroup || account.type}
            </span>
            <span>&bull; Normal: {account.normalSide}</span>
            {account.gstApplicability && <span>&bull; GST: {account.gstApplicability}</span>}
            {account.tdsSection && <span>&bull; TDS Sec: {account.tdsSection}</span>}
            <span>&bull; Period: {startDate} to {endDate}</span>
          </div>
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
            href={`/api/accounting/export?report=ledger&format=csv&accountId=${account.id}&startDate=${startDate}&endDate=${endDate}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>CSV</span>
          </a>
          <a
            href={`/api/accounting/export?report=ledger&format=xlsx&accountId=${account.id}&startDate=${startDate}&endDate=${endDate}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition"
          >
            <Download className="w-3.5 h-3.5" />
            <span>XLSX</span>
          </a>
        </div>
      </div>

      {/* Period Filter Bar (Alt+F2) */}
      <div className="bg-card border border-border/40 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <Calendar className="w-4 h-4 text-muted-foreground" />
          <input
            ref={fromInputRef}
            type="date"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-medium text-foreground"
            aria-label="Statement start date"
          />
          <span className="text-xs text-muted-foreground">to</span>
          <input
            type="date"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-medium text-foreground"
            aria-label="Statement end date"
          />
          <button
            type="button"
            onClick={() => applyRange(from, to)}
            className="px-3 py-1.5 rounded-xl bg-[#00875A] text-white text-xs font-semibold"
          >
            Apply Period
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => applyPreset("CURRENT_FY")}
            className="px-2.5 py-1.5 rounded-lg border border-border/50 hover:bg-muted/60 text-muted-foreground hover:text-foreground font-medium"
          >
            Current FY
          </button>
          <button
            type="button"
            onClick={() => applyPreset("THIS_MONTH")}
            className="px-2.5 py-1.5 rounded-lg border border-border/50 hover:bg-muted/60 text-muted-foreground hover:text-foreground font-medium"
          >
            This Month
          </button>
          <button
            type="button"
            onClick={() => applyPreset("LAST_30")}
            className="px-2.5 py-1.5 rounded-lg border border-border/50 hover:bg-muted/60 text-muted-foreground hover:text-foreground font-medium"
          >
            Last 30 Days
          </button>
          <kbd className="ml-1 px-1.5 py-0.5 rounded bg-muted text-[10px] font-mono text-muted-foreground">
            Alt+F2
          </kbd>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          ["Opening Balance", openingBalance],
          ["Period Debits", periodDebits],
          ["Period Credits", periodCredits],
          ["Closing Balance", closingBalance],
        ].map(([label, val]) => (
          <div key={label} className="bg-card p-4 rounded-2xl border border-border/40 shadow-sm">
            <div className="text-xs font-medium text-muted-foreground">{label}</div>
            <div className="text-lg font-bold text-foreground font-mono tabular-nums mt-1">
              ₹{Number(val).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </div>
          </div>
        ))}
      </div>

      {/* Statement Table */}
      <div className="bg-card rounded-2xl border border-border/40 shadow-sm overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-muted/40 text-muted-foreground border-b border-border/40 text-xs uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3 font-semibold">Date</th>
              <th className="px-4 py-3 font-semibold">Voucher / Ref</th>
              <th className="px-4 py-3 font-semibold">Particulars &amp; Narration</th>
              <th className="px-4 py-3 font-semibold text-right">Debit</th>
              <th className="px-4 py-3 font-semibold text-right">Credit</th>
              <th className="px-4 py-3 font-semibold text-right">Running Balance</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {lines.map((l) => (
              <tr key={l.id} className="hover:bg-muted/25 transition-colors">
                <td className="px-4 py-2.5 text-foreground whitespace-nowrap tabular-nums">
                  {l.date}
                </td>
                <td className="px-4 py-2.5 font-mono text-xs whitespace-nowrap">
                  {l.voucherId ? (
                    <Link
                      href={`${basePath}/vouchers?voucherId=${encodeURIComponent(l.voucherId)}` as any}
                      className="text-[#00875A] dark:text-[#63E6BE] hover:underline font-semibold"
                    >
                      {l.voucherNumber || l.transactionNumber}
                    </Link>
                  ) : (
                    <span className="text-muted-foreground">{l.transactionNumber}</span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-foreground">{l.description}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-foreground">
                  {Number(l.debitAmount) > 0 ? `₹${Number(l.debitAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}` : "—"}
                </td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums text-foreground">
                  {Number(l.creditAmount) > 0 ? `₹${Number(l.creditAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}` : "—"}
                </td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold text-foreground">
                  ₹{Number(l.runningBalance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                </td>
              </tr>
            ))}
            {lines.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                  No posted entries in this period.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
