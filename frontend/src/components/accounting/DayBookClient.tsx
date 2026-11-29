"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { BookOpen, Download, Printer, Search } from "lucide-react";
import type { DayBookRow } from "@schoolmitra/backend/lib/dayBookService";
import { useTallyHotkeys } from "./useTallyHotkeys";
import { cn } from "@/lib/utils";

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
  const startDateRef = useRef<HTMLInputElement>(null);
  const [startDate, setStartDate] = useState(initStart);
  const [endDate, setEndDate] = useState(initEnd);
  const [search, setSearch] = useState("");

  useTallyHotkeys({
    onDateFilterFocus: () => startDateRef.current?.focus(),
    onVoucherType: (hotType) => {
      router.push(`${basePath}/vouchers?new=${hotType}` as any);
    },
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        (r.voucherNumber || r.transactionNumber || "").toLowerCase().includes(q) ||
        (r.accountName || "").toLowerCase().includes(q) ||
        (r.accountCode || "").toLowerCase().includes(q) ||
        (r.narration || "").toLowerCase().includes(q),
    );
  }, [rows, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card p-6 rounded-2xl border border-border/40 shadow-xs print:border-0 print:shadow-none">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] border border-emerald-500/20 print:hidden">
            <BookOpen className="w-3.5 h-3.5" /> Chronological General Register
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Review the Day Book
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Chronological double-entry ledger register with period balancing ({startDate} to {endDate}).
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            Print
          </button>
          <a
            href={`/api/accounting/export?report=day-book&format=csv&startDate=${startDate}&endDate=${endDate}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </a>
          <a
            href={`/api/accounting/export?report=day-book&format=xlsx&startDate=${startDate}&endDate=${endDate}`}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </a>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 bg-card p-4 rounded-2xl border border-border/40 print:hidden">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={startDateRef}
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            aria-label="Start date (Alt+F2)"
            className="px-3 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-mono text-foreground"
          />
          <span className="text-muted-foreground text-xs">to</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-label="End date"
            className="px-3 py-1.5 rounded-xl border border-border/60 bg-background text-xs font-mono text-foreground"
          />
          <button
            type="button"
            onClick={() =>
              router.push(`${basePath}/day-book?startDate=${startDate}&endDate=${endDate}` as any)
            }
            className="px-3.5 py-1.5 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition cursor-pointer"
          >
            Apply (Alt+F2)
          </button>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search voucher, account..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8 pr-3 py-1.5 rounded-xl border border-border/60 bg-background text-xs text-foreground"
            />
          </div>
        </div>
        <div className="text-xs font-mono tabular-nums font-bold text-foreground">
          Dr ₹{Number(totalDebits).toLocaleString("en-IN", { minimumFractionDigits: 2 })} | Cr ₹
          {Number(totalCredits).toLocaleString("en-IN", { minimumFractionDigits: 2 })}{" "}
          <span
            className={cn(
              "ml-1",
              isBalanced
                ? "text-[#00875A] dark:text-[#63E6BE]"
                : "text-rose-600 dark:text-rose-400",
            )}
          >
            ({isBalanced ? "Balanced" : "Variance"})
          </span>
        </div>
      </div>

      <div className="bg-card rounded-2xl border border-border/40 overflow-x-auto shadow-xs">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="bg-muted/40 text-muted-foreground border-b border-border/40 uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3 font-semibold">Date</th>
              <th className="px-4 py-3 font-semibold">Voucher / Ref</th>
              <th className="px-4 py-3 font-semibold">Account</th>
              <th className="px-4 py-3 font-semibold">Narration</th>
              <th className="px-4 py-3 font-semibold text-right">Debit</th>
              <th className="px-4 py-3 font-semibold text-right">Credit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                  No ledger entries found in this period.
                </td>
              </tr>
            ) : (
              filtered.map((r, i) => (
                <tr key={`${r.ledgerTransactionId}-${r.side}-${i}`} className="hover:bg-muted/20">
                  <td className="px-4 py-2.5 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                    {r.transactionDate}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-foreground whitespace-nowrap">
                    {r.voucherNumber || r.transactionNumber}
                  </td>
                  <td className="px-4 py-2.5">
                    {r.accountId ? (
                      <Link
                        href={`${basePath}/ledgers/${r.accountId}` as any}
                        className="font-medium text-[#00875A] dark:text-[#63E6BE] hover:underline"
                      >
                        {r.accountCode} — {r.accountName}
                      </Link>
                    ) : (
                      <span>{r.accountName}</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-foreground max-w-md">{r.narration}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                    {Number(r.debitAmount) > 0
                      ? `₹${Number(r.debitAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
                      : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                    {Number(r.creditAmount) > 0
                      ? `₹${Number(r.creditAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
                      : "—"}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
