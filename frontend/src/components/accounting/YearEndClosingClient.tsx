"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { executeYearEndClosingAction } from "./actions";
import type { YearEndClosingPreview } from "@schoolmitra/backend/lib/yearEndClosingService";

interface Props {
  preview: YearEndClosingPreview | null;
  canClose: boolean;
}

export function YearEndClosingClient({ preview, canClose }: Props) {
  const router = useRouter();
  const [nextStart, setNextStart] = useState("2027-04-01");
  const [nextEnd, setNextEnd] = useState("2028-03-31");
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
        setDoneMsg("FY closed, new FY opened with opening balances");
        router.refresh();
      } else {
        setErrorMsg(res.error);
      }
    });
  }

  return (
    <div className="p-6 max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Close the financial year
        </h1>
        <p className="text-sm text-slate-600">
          Close revenue &amp; expense nets into RETAINED-SURPLUS, lock the fiscal period, and open the next FY.
        </p>
      </div>

      {doneMsg && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-medium">
          {doneMsg}
        </div>
      )}
      {errorMsg && (
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-sm">
          {errorMsg}
        </div>
      )}

      {!preview ? (
        <div className="bg-white rounded-xl border border-slate-200 p-6 text-sm text-slate-500">
          No OPEN fiscal period available to close.
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-slate-900">
              Period: {preview.financialYearStart} to {preview.financialYearEnd}
            </div>
            <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-indigo-50 text-indigo-800">
              {preview.status}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-xs text-slate-500">Pending Approvals</div>
              <div className="text-lg font-bold text-slate-900">
                {preview.pendingApprovalCount}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-xs text-slate-500">Projected Net Surplus</div>
              <div className="text-lg font-bold text-emerald-700">
                ₹{Number(preview.netSurplus).toLocaleString("en-IN")}
              </div>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
              <div className="text-xs text-slate-500">Accounts to Close / Carry</div>
              <div className="text-lg font-bold text-slate-900">
                {preview.closingAccounts.length} / {preview.carriedForwardAccountsCount}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Next FY Start
              </label>
              <input
                type="date"
                value={nextStart}
                onChange={(e) => setNextStart(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Next FY End
              </label>
              <input
                type="date"
                value={nextEnd}
                onChange={(e) => setNextEnd(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
              />
            </div>
          </div>

          {canClose ? (
            <button
              type="button"
              disabled={isPending || !preview.isReadyToClose}
              onClick={handleClose}
              className="px-4 py-2 rounded-lg bg-rose-600 text-white text-sm font-medium hover:bg-rose-700 disabled:opacity-50"
            >
              {isPending ? "Closing FY..." : "Approve and Close (Fiscal Lock)"}
            </button>
          ) : (
            <div className="text-xs text-amber-700">
              Only PRINCIPAL or SUPER_ADMIN can execute the fiscal lock.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
