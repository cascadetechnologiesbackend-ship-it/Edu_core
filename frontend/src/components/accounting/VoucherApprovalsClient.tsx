"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { approveVoucherAction, rejectVoucherAction } from "./actions";

export interface PendingVoucherView {
  id: string;
  voucherNumber: string;
  voucherType: string;
  voucherDate: string;
  narration: string;
  amount: string;
  lines: Array<{
    id: string;
    accountLabel: string;
    debitAmount: string;
    creditAmount: string;
  }>;
}

export function VoucherApprovalsClient({
  pending,
}: {
  pending: PendingVoucherView[];
}) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleApprove(id: string) {
    setMessage(null);
    startTransition(async () => {
      const res = await approveVoucherAction(id);
      if (res.success) {
        setMessage(`Voucher ${res.voucherNumber} posted to general ledger.`);
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  function handleReject(id: string) {
    const reason = window.prompt("Enter rejection reason:");
    if (!reason) return;
    setMessage(null);
    startTransition(async () => {
      const res = await rejectVoucherAction(id, reason);
      if (res.success) {
        setMessage("Voucher returned to DRAFT.");
        router.refresh();
      } else {
        setMessage(res.error);
      }
    });
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Approve vouchers</h1>
        <p className="text-sm text-slate-600">
          Maker-checker verification queue. Approvers must differ from the preparer.
        </p>
      </div>

      {message && (
        <div className="p-3 rounded-lg bg-indigo-50 border border-indigo-200 text-sm text-indigo-900">
          {message}
        </div>
      )}

      {pending.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          No vouchers awaiting approval.
        </div>
      ) : (
        <div className="space-y-4">
          {pending.map((v) => (
            <div
              key={v.id}
              className="bg-white rounded-xl border border-slate-200 p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">
                    {v.voucherNumber} • {v.voucherType} ({v.voucherDate})
                  </div>
                  <div className="text-sm text-slate-600">{v.narration}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900">
                    ₹{Number(v.amount).toLocaleString("en-IN")}
                  </span>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleApprove(v.id)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700"
                  >
                    Approve & Post
                  </button>
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => handleReject(v.id)}
                    className="px-3 py-1.5 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700"
                  >
                    Reject
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {v.lines.map((l) => (
                  <div
                    key={l.id}
                    className="p-2 rounded bg-slate-50 border border-slate-200 text-xs flex justify-between"
                  >
                    <span>{l.accountLabel}</span>
                    <span className="font-mono">
                      {Number(l.debitAmount) > 0
                        ? `Dr ₹${l.debitAmount}`
                        : `Cr ₹${l.creditAmount}`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
