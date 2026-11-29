"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Calendar, CheckCircle2, Lock } from "lucide-react";
import { executeYearEndClosingAction } from "./actions";
import type { YearEndClosingPreview } from "@schoolmitra/backend/lib/yearEndClosingService";

interface Props {
  preview: YearEndClosingPreview | null;
  canClose: boolean;
}

function computeNextFiscalDates(currentEndIso?: string): {
  nextStart: string;
  nextEnd: string;
} {
  if (!currentEndIso || !/^\d{4}-\d{2}-\d{2}$/.test(currentEndIso)) {
    const yr = new Date().getFullYear() + 1;
    return { nextStart: `${yr}-04-01`, nextEnd: `${yr + 1}-03-31` };
  }
  const endDt = new Date(`${currentEndIso}T00:00:00.000Z`);
  const nextStartDt = new Date(endDt.getTime() + 86400000);
  const nextEndDt = new Date(
    Date.UTC(
      nextStartDt.getUTCFullYear() + 1,
      nextStartDt.getUTCMonth(),
      nextStartDt.getUTCDate() - 1,
    ),
  );
  return {
    nextStart: nextStartDt.toISOString().slice(0, 10),
    nextEnd: nextEndDt.toISOString().slice(0, 10),
  };
}

export function YearEndClosingClient({ preview, canClose }: Props) {
  const router = useRouter();
  const initialRange = computeNextFiscalDates(preview?.financialYearEnd);
  const [nextStart, setNextStart] = useState(initialRange.nextStart);
  const [nextEnd, setNextEnd] = useState(initialRange.nextEnd);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleClose() {
    if (!preview) return;
    setErrorMsg(null);
    startTransition(async () => {
      const res = await executeYearEndClosingAction({
        fiscalPeriodId: preview.fiscalPeriodId,
        nextPeriodStart: nextStart,
        nextPeriodEnd: nextEnd,
      });
      if (res.success) {
        setDoneMsg("FY closed, new FY opened with carried-forward opening balances.");
        router.refresh();
      } else {
        setErrorMsg(res.error);
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="bg-card p-6 rounded-2xl border border-border/40 shadow-xs">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] border border-emerald-500/20">
          <Lock className="w-3.5 h-3.5" /> Statutory Period Rollover
        </span>
        <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
          Close the Financial Year
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Close Revenue &amp; Expense nets into Retained Surplus (3110), lock the fiscal period, and carry Asset/Liability balances into the next FY.
        </p>
      </div>

      {doneMsg && (
        <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-[#00875A] dark:text-[#63E6BE] text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          {doneMsg}
        </div>
      )}
      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-semibold">
          {errorMsg}
        </div>
      )}

      {!preview ? (
        <div className="bg-card rounded-2xl border border-border/40 p-8 text-center text-sm text-muted-foreground">
          <Calendar className="w-6 h-6 mx-auto mb-2 opacity-40" />
          No OPEN fiscal period available to close.
        </div>
      ) : (
        <div className="bg-card rounded-2xl border border-border/40 p-6 space-y-5 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border/40">
            <div className="font-semibold text-foreground font-mono text-sm">
              Active FY Period: {preview.financialYearStart} to {preview.financialYearEnd}
            </div>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE]">
              {preview.status}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-muted/30 border border-border/40">
              <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Pending Approvals
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-foreground mt-1">
                {preview.pendingApprovalCount}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-muted/30 border border-border/40">
              <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Projected Net Surplus
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-[#00875A] dark:text-[#63E6BE] mt-1">
                ₹{Number(preview.netSurplus).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
              </div>
            </div>
            <div className="p-4 rounded-xl bg-muted/30 border border-border/40">
              <div className="text-[11px] uppercase tracking-wider text-muted-foreground">
                Accounts to Close / Carry Forward
              </div>
              <div className="text-xl font-bold font-mono tabular-nums text-foreground mt-1">
                {preview.closingAccounts.length} / {preview.carriedForwardAccountsCount}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Next FY Start Date
              </label>
              <input
                type="date"
                value={nextStart}
                onChange={(e) => setNextStart(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono text-foreground"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                Next FY End Date
              </label>
              <input
                type="date"
                value={nextEnd}
                onChange={(e) => setNextEnd(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono text-foreground"
              />
            </div>
          </div>

          {canClose ? (
            <button
              type="button"
              disabled={isPending || !preview.isReadyToClose}
              onClick={handleClose}
              className="px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition disabled:opacity-50 cursor-pointer"
            >
              {isPending ? "Closing Fiscal Year..." : "Approve and Close (Fiscal Lock)"}
            </button>
          ) : (
            <div className="text-xs text-amber-600 dark:text-amber-400">
              Only PRINCIPAL or SUPER_ADMIN can execute the fiscal lock.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
