"use client";

import React, { useEffect } from "react";
import { Printer, X, CheckCircle2, Clock } from "lucide-react";

export interface VoucherPrintLineItem {
  id: string;
  accountCode: string;
  accountName: string;
  debitAmount: string;
  creditAmount: string;
  costCentreLabel?: string | null | undefined;
}

export interface VoucherPrintItem {
  voucherNumber: string;
  voucherType: string;
  voucherDate: string;
  status: string;
  narration: string;
  amount: string;
  partyLabel?: string | null | undefined;
  billReference?: string | null | undefined;
  instrumentNumber?: string | null | undefined;
  instrumentDate?: string | null | undefined;
  isPostDated?: boolean | undefined;
  pdcDate?: string | null | undefined;
  costCentreLabel?: string | null | undefined;
  lines: VoucherPrintLineItem[];
}

const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];

const TENS = [
  "",
  "",
  "Twenty",
  "Thirty",
  "Forty",
  "Fifty",
  "Sixty",
  "Seventy",
  "Eighty",
  "Ninety",
];

function twoDigitWords(n: number): string {
  if (n === 0) return "";
  if (n < 20) return ONES[n] || "";
  const t = Math.floor(n / 10);
  const o = n % 10;
  return `${TENS[t] || ""}${o ? ` ${ONES[o]}` : ""}`.trim();
}

function threeDigitWords(n: number): string {
  if (n === 0) return "";
  const h = Math.floor(n / 100);
  const rem = n % 100;
  return `${h ? `${ONES[h]} Hundred` : ""}${rem ? `${h ? " " : ""}${twoDigitWords(rem)}` : ""}`.trim();
}

export function formatIndianRupeesInWords(value: string | number): string {
  const num = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(num) || num <= 0) return "Rupees Zero Only";

  const whole = Math.floor(num);
  const paise = Math.round((num - whole) * 100);

  const crore = Math.floor(whole / 10000000);
  const lakh = Math.floor((whole % 10000000) / 100000);
  const thousand = Math.floor((whole % 100000) / 1000);
  const rest = whole % 1000;

  const parts: string[] = [];
  if (crore) parts.push(`${threeDigitWords(crore)} Crore`);
  if (lakh) parts.push(`${twoDigitWords(lakh)} Lakh`);
  if (thousand) parts.push(`${twoDigitWords(thousand)} Thousand`);
  if (rest) parts.push(threeDigitWords(rest));

  const mainText = parts.length > 0 ? `Rupees ${parts.join(" ")}` : "Rupees Zero";
  if (paise > 0) {
    return `${mainText} and ${twoDigitWords(paise)} Paise Only`;
  }
  return `${mainText} Only`;
}

interface Props {
  voucher: VoucherPrintItem;
  schoolName?: string | undefined;
  onClose: () => void;
}

export function VoucherPrintSheet({ voucher, schoolName, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const totalDr = voucher.lines.reduce((s, l) => s + Number(l.debitAmount || 0), 0);
  const totalCr = voucher.lines.reduce((s, l) => s + Number(l.creditAmount || 0), 0);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Printable Voucher ${voucher.voucherNumber}`}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm overflow-y-auto p-4 md:p-8 print:static print:bg-transparent print:p-0 print:overflow-visible"
    >
      <div className="max-w-3xl mx-auto space-y-3">
        <div className="flex items-center justify-between gap-3 bg-card border border-border/40 rounded-2xl px-4 py-2.5 shadow-lg print:hidden">
          <span className="text-xs font-semibold text-muted-foreground">
            Voucher Print Preview • Esc to close
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Voucher
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Close
            </button>
          </div>
        </div>

        <div className="bg-card text-foreground border border-border/40 rounded-3xl shadow-2xl p-6 md:p-8 space-y-6 print:bg-white print:text-black print:shadow-none print:border print:border-slate-400 print:rounded-none">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-border/40 print:border-slate-300">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#00875A] dark:text-[#63E6BE] print:text-slate-600">
                {schoolName || "Institutional General Ledger"}
              </p>
              <h2 className="text-xl font-bold tracking-tight mt-0.5">
                {voucher.voucherType} VOUCHER
              </h2>
              <p className="text-xs font-mono text-muted-foreground mt-0.5 print:text-slate-600">
                No: <strong className="text-foreground print:text-black">{voucher.voucherNumber}</strong>
              </p>
            </div>

            <div className="text-right space-y-1">
              <div className="text-xs text-muted-foreground print:text-slate-600">
                Date:{" "}
                <span className="font-mono font-semibold text-foreground print:text-black tabular-nums">
                  {voucher.voucherDate}
                </span>
              </div>
              <div className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-muted border border-border/40 print:border-slate-300">
                {voucher.status === "POSTED" ? (
                  <CheckCircle2 className="w-3 h-3 text-[#00875A]" />
                ) : (
                  <Clock className="w-3 h-3 text-amber-500" />
                )}
                {voucher.status}
              </div>
              {voucher.isPostDated && (
                <div className="text-[11px] font-mono font-semibold text-amber-600 dark:text-amber-400">
                  Post-Dated (PDC): {voucher.pdcDate || "Scheduled"}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-muted/30 p-3.5 rounded-2xl border border-border/40 print:bg-slate-50 print:border-slate-300">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                Party / Ledger Account
              </span>
              <span className="font-semibold">{voucher.partyLabel || "General / System"}</span>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                Bill Ref / Instrument
              </span>
              <span className="font-mono">
                {voucher.billReference || "—"}
                {voucher.instrumentNumber ? ` • Inst: ${voucher.instrumentNumber}` : ""}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground block">
                Cost Centre
              </span>
              <span>{voucher.costCentreLabel || "Unallocated"}</span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border/40 print:border-slate-300">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-muted/50 border-b border-border/40 print:bg-slate-100 print:border-slate-300">
                  <th className="py-2.5 px-3 font-semibold">Particulars (Account Head)</th>
                  <th className="py-2.5 px-3 font-semibold">Cost Centre</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Debit (₹)</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Credit (₹)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40 print:divide-slate-200">
                {voucher.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="py-2.5 px-3">
                      <span className="font-mono text-[11px] text-muted-foreground mr-1.5 print:text-slate-600">
                        {line.accountCode}
                      </span>
                      <span className="font-medium">{line.accountName}</span>
                    </td>
                    <td className="py-2.5 px-3 text-muted-foreground print:text-slate-600">
                      {line.costCentreLabel || voucher.costCentreLabel || "—"}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {Number(line.debitAmount) > 0
                        ? Number(line.debitAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })
                        : "—"}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {Number(line.creditAmount) > 0
                        ? Number(line.creditAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-muted/40 border-t border-border/60 font-bold print:bg-slate-100 print:border-slate-400">
                  <td colSpan={2} className="py-2.5 px-3 text-right uppercase tracking-wider text-[11px]">
                    Voucher Totals
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    ₹{totalDr.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                    ₹{totalCr.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          <div className="space-y-2 text-xs">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                Amount (in words):{" "}
              </span>
              <span className="font-semibold">
                {formatIndianRupeesInWords(totalDr || voucher.amount)}
              </span>
            </div>
            <div className="p-3 rounded-2xl bg-muted/20 border border-border/40 print:bg-slate-50 print:border-slate-300">
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground block mb-0.5">
                On Account Of / Narration
              </span>
              <p className="text-foreground print:text-black">{voucher.narration}</p>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 pt-8 text-center text-xs">
            <div className="border-t border-border/60 pt-2 print:border-slate-400">
              Prepared By
            </div>
            <div className="border-t border-border/60 pt-2 print:border-slate-400">
              Verified By (Accountant)
            </div>
            <div className="border-t border-border/60 pt-2 print:border-slate-400">
              Authorised Signatory
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
