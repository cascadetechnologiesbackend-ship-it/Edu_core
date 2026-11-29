"use client";

import React, { useState, useTransition } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, XCircle, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { approveVoucherAction, rejectVoucherAction } from "./actions";
import { cn } from "@/lib/utils";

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
  basePath = "/school/accounting",
  pending,
}: {
  basePath?: string | undefined;
  pending: PendingVoucherView[];
}) {
  const router = useRouter();
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [rejectTarget, setRejectTarget] = useState<PendingVoucherView | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [isPending, startTransition] = useTransition();

  function toggleSelection(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function handleApprove(id: string) {
    startTransition(async () => {
      const res = await approveVoucherAction(id);
      if (res.success) {
        toast.success(`Voucher ${res.voucherNumber} posted to general ledger.`);
        setSelectedIds((prev) => prev.filter((item) => item !== id));
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handleBatchApprove() {
    if (selectedIds.length === 0) return;
    startTransition(async () => {
      let ok = 0;
      let failed = 0;
      for (const id of selectedIds) {
        const res = await approveVoucherAction(id);
        if (res.success) ok += 1;
        else failed += 1;
      }
      if (ok > 0) {
        toast.success(
          `Approved ${ok} voucher(s)${failed > 0 ? ` (${failed} failed/maker-checker skipped)` : ""}.`,
        );
      } else {
        toast.error("Selected vouchers could not be approved (check maker-checker restriction).");
      }
      setSelectedIds([]);
      router.refresh();
    });
  }

  function confirmReject() {
    if (!rejectTarget || rejectReason.trim().length < 3) {
      toast.error("Enter a rejection reason (minimum 3 characters).");
      return;
    }
    const targetId = rejectTarget.id;
    startTransition(async () => {
      const res = await rejectVoucherAction(targetId, rejectReason.trim());
      if (res.success) {
        toast.success(`Voucher ${rejectTarget.voucherNumber} returned to DRAFT.`);
        setRejectTarget(null);
        setRejectReason("");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-card p-6 rounded-2xl border border-border/40 shadow-xs">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] border border-emerald-500/20">
            <ShieldCheck className="w-3.5 h-3.5" /> Maker-Checker Governance
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Approve Pending Vouchers
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Dual-control authorization queue. Approvers must differ from the voucher preparer.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {selectedIds.length > 0 && (
            <button
              type="button"
              disabled={isPending}
              onClick={handleBatchApprove}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition cursor-pointer"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Approve Selected ({selectedIds.length})
            </button>
          )}
          <Link
            href={`${basePath}/vouchers` as any}
            className="inline-flex items-center px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition"
          >
            Back to Vouchers
          </Link>
        </div>
      </div>

      {pending.length === 0 ? (
        <div className="bg-card rounded-2xl border border-border/40 p-10 text-center space-y-2">
          <CheckCircle2 className="w-7 h-7 text-[#00875A] dark:text-[#63E6BE] mx-auto" />
          <p className="text-sm font-semibold text-foreground">All caught up</p>
          <p className="text-xs text-muted-foreground">
            No manual vouchers are awaiting authorization.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {pending.map((v) => {
            const isChecked = selectedIds.includes(v.id);
            return (
              <div
                key={v.id}
                className={cn(
                  "bg-card rounded-2xl border p-5 space-y-4 transition shadow-xs",
                  isChecked ? "border-[#00875A]" : "border-border/40",
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Select ${v.voucherNumber}`}
                      checked={isChecked}
                      onChange={() => toggleSelection(v.id)}
                      className="mt-1 accent-[#00875A] w-4 h-4 cursor-pointer"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-foreground">
                          {v.voucherNumber}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-muted text-muted-foreground">
                          {v.voucherType}
                        </span>
                        <span className="text-xs font-mono tabular-nums text-muted-foreground">
                          {v.voucherDate}
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">{v.narration}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-base font-bold text-foreground mr-2">
                      ₹{Number(v.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </span>
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => handleApprove(v.id)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Approve & Post
                    </button>
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => {
                        setRejectTarget(v);
                        setRejectReason("");
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-xs font-semibold transition cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Reject
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {v.lines.map((l) => (
                    <div
                      key={l.id}
                      className="px-3 py-2 rounded-xl bg-muted/30 border border-border/40 text-xs flex justify-between items-center"
                    >
                      <span className="text-foreground truncate pr-2">{l.accountLabel}</span>
                      <span className="font-mono tabular-nums font-semibold shrink-0">
                        {Number(l.debitAmount) > 0
                          ? `Dr ₹${Number(l.debitAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`
                          : `Cr ₹${Number(l.creditAmount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <DialogPrimitive.Root
        open={Boolean(rejectTarget)}
        onOpenChange={(open) => {
          if (!open) setRejectTarget(null);
        }}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
          <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[92vw] max-w-md rounded-3xl bg-card border border-border/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <DialogPrimitive.Title className="text-base font-bold text-foreground">
                Return Voucher {rejectTarget?.voucherNumber} to Draft
              </DialogPrimitive.Title>
              <DialogPrimitive.Close className="p-1.5 rounded-xl text-muted-foreground hover:bg-muted/60">
                <X className="w-4 h-4" />
              </DialogPrimitive.Close>
            </div>
            <DialogPrimitive.Description className="text-xs text-muted-foreground">
              The preparer will see this note and can edit and resubmit the voucher.
            </DialogPrimitive.Description>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Rejection reason (minimum 3 characters)..."
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-border/60 bg-background text-xs font-semibold text-foreground cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending || rejectReason.trim().length < 3}
                onClick={confirmReject}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {isPending ? "Returning..." : "Confirm Return"}
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  );
}
