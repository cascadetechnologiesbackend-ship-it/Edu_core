"use client";

import React, { useMemo, useState, useTransition } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Search,
  X,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import type { ChequeInstrumentView } from "@schoolmitra/backend/lib/chequeAndPettyCashService";
import {
  bounceChequeAction,
  clearChequeAction,
  depositChequeAction,
} from "./actions";
import { cn } from "@/lib/utils";

interface BankOption {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
}

interface Props {
  basePath: string;
  cheques: ChequeInstrumentView[];
  bankAccounts: BankOption[];
  summary: {
    postDatedTotal: string;
    depositedTotal: string;
    clearedTotal: string;
    bouncedTotal: string;
  };
  canMutate: boolean;
}

export function ChequesPdcClient({
  basePath,
  cheques,
  bankAccounts,
  summary,
  canMutate,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [directionFilter, setDirectionFilter] = useState("ALL");
  const [search, setSearch] = useState("");

  const [depositTarget, setDepositTarget] = useState<ChequeInstrumentView | null>(null);
  const [depositBankId, setDepositBankId] = useState(bankAccounts[0]?.id || "");

  const [bounceTarget, setBounceTarget] = useState<ChequeInstrumentView | null>(null);
  const [bounceReason, setBounceReason] = useState("");
  const [bankCharges, setBankCharges] = useState("295");
  const [penaltyFeeAmount, setPenaltyFeeAmount] = useState("500");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cheques.filter((c) => {
      if (statusFilter !== "ALL" && c.status !== statusFilter) return false;
      if (directionFilter !== "ALL" && c.direction !== directionFilter) return false;
      if (!q) return true;
      return (
        c.chequeNumber.toLowerCase().includes(q) ||
        (c.partyName || "").toLowerCase().includes(q) ||
        (c.drawnOnBank || "").toLowerCase().includes(q)
      );
    });
  }, [cheques, statusFilter, directionFilter, search]);

  function handleDepositConfirm() {
    if (!depositTarget) return;
    startTransition(async () => {
      const res = await depositChequeAction(depositTarget.id, depositBankId || null);
      if (res.success) {
        toast.success(`Cheque #${depositTarget.chequeNumber} marked Deposited.`);
        setDepositTarget(null);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handleClear(c: ChequeInstrumentView) {
    startTransition(async () => {
      const res = await clearChequeAction(c.id);
      if (res.success) {
        toast.success(`Cheque #${c.chequeNumber} cleared cleanly.`);
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handleBounceConfirm() {
    if (!bounceTarget) return;
    if (bounceReason.trim().length < 3) {
      toast.error("Please enter the cheque bounce reason (min 3 characters).");
      return;
    }
    startTransition(async () => {
      const res = await bounceChequeAction({
        chequeId: bounceTarget.id,
        reason: bounceReason.trim(),
        bankCharges: Number(bankCharges) || 0,
        penaltyFeeAmount:
          bounceTarget.direction === "INWARD_FEE"
            ? Number(penaltyFeeAmount) || 0
            : 0,
      });
      if (res.success) {
        toast.success(
          `Cheque #${bounceTarget.chequeNumber} bounced. Reversal posted & dues reopened.`,
        );
        setBounceTarget(null);
        setBounceReason("");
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
            <CreditCard className="w-3.5 h-3.5" /> Cheques & PDC Clearing Control
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Cheque & Post-Dated (PDC) Register
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Track inward fee cheques and outward vendor cheques through PDC holding, bank clearing, or dishonour reversal.
          </p>
        </div>

        <Link
          href={`${basePath}/vouchers` as any}
          className="inline-flex items-center px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition"
        >
          Voucher Entry (F4–F9)
        </Link>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: "Post-Dated (PDC Hold)",
            value: summary.postDatedTotal,
            tone: "text-amber-600 dark:text-amber-400",
          },
          {
            label: "Deposited / In Clearing",
            value: summary.depositedTotal,
            tone: "text-foreground",
          },
          {
            label: "Cleared & Realised",
            value: summary.clearedTotal,
            tone: "text-[#00875A] dark:text-[#63E6BE]",
          },
          {
            label: "Bounced / Returned",
            value: summary.bouncedTotal,
            tone: "text-rose-600 dark:text-rose-400",
          },
        ].map((card) => (
          <div
            key={card.label}
            className="bg-card p-4 rounded-2xl border border-border/40 shadow-xs"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              {card.label}
            </div>
            <div className={cn("text-xl font-bold font-mono tabular-nums mt-1", card.tone)}>
              ₹{Number(card.value).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 bg-card p-3.5 rounded-2xl border border-border/40">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search cheque no, student/vendor, drawn bank..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
        >
          <option value="ALL">All Statuses</option>
          {["POST_DATED", "DEPOSITED", "CLEARED", "BOUNCED"].map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          value={directionFilter}
          onChange={(e) => setDirectionFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
        >
          <option value="ALL">All Directions</option>
          <option value="INWARD_FEE">Inward (Fee / Receipt)</option>
          <option value="OUTWARD_EXPENSE">Outward (Vendor / Expense)</option>
        </select>
      </div>

      {/* Cheques Table */}
      <div className="bg-card rounded-2xl border border-border/40 overflow-x-auto shadow-xs">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="bg-muted/40 text-muted-foreground border-b border-border/40 uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3 font-semibold">Cheque #</th>
              <th className="px-4 py-3 font-semibold">Cheque Date</th>
              <th className="px-4 py-3 font-semibold">Direction & Party</th>
              <th className="px-4 py-3 font-semibold">Bank / Drawn On</th>
              <th className="px-4 py-3 font-semibold text-right">Amount</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">
                  No cheque instruments match your current filters.
                </td>
              </tr>
            ) : (
              filtered.map((c) => (
                <tr key={c.id} className="hover:bg-muted/20">
                  <td className="px-4 py-3 font-mono font-semibold text-foreground whitespace-nowrap">
                    {c.chequeNumber}
                    {c.isPostDated && (
                      <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-400">
                        PDC
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                    {c.chequeDate}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-foreground">
                      {c.partyName || c.partyType || "Counter Party"}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {c.direction === "INWARD_FEE" ? "Inward Receipt" : "Outward Payment"}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    <div>{c.bankAccountLabel || "Unassigned Bank"}</div>
                    {c.drawnOnBank && (
                      <div className="text-[10px]">Drawn on: {c.drawnOnBank}</div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-bold text-foreground whitespace-nowrap">
                    ₹{Number(c.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border",
                        c.status === "CLEARED"
                          ? "bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE] border-emerald-500/20"
                          : c.status === "BOUNCED"
                            ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20"
                            : c.status === "POST_DATED"
                              ? "bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20"
                              : "bg-muted text-foreground border-border/50",
                      )}
                    >
                      {c.status === "CLEARED" ? (
                        <CheckCircle2 className="w-3 h-3" />
                      ) : c.status === "BOUNCED" ? (
                        <XCircle className="w-3 h-3" />
                      ) : (
                        <Clock className="w-3 h-3" />
                      )}
                      {c.status}
                    </span>
                    {c.bounceReason && (
                      <div className="text-[10px] text-rose-600 dark:text-rose-400 mt-0.5">
                        {c.bounceReason}
                        {Number(c.bankCharges) > 0 ? ` (Chg: ₹${c.bankCharges})` : ""}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    {canMutate && (c.status === "POST_DATED" || c.status === "DEPOSITED" || c.status === "CLEARED") && (
                      <div className="inline-flex items-center gap-1.5">
                        {c.status === "POST_DATED" && (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => {
                              setDepositTarget(c);
                              setDepositBankId(c.bankAccountId || bankAccounts[0]?.id || "");
                            }}
                            className="px-2.5 py-1 rounded-lg border border-border/50 bg-background hover:bg-muted/60 text-[11px] font-semibold text-foreground cursor-pointer"
                          >
                            Deposit
                          </button>
                        )}
                        {(c.status === "POST_DATED" || c.status === "DEPOSITED") && (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => handleClear(c)}
                            className="px-2.5 py-1 rounded-lg bg-[#00875A] hover:bg-[#00734D] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() => {
                            setBounceTarget(c);
                            setBounceReason("");
                          }}
                          className="px-2.5 py-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 text-[11px] font-semibold cursor-pointer"
                        >
                          Bounce
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Deposit Bank Dialog */}
      <DialogPrimitive.Root
        open={Boolean(depositTarget)}
        onOpenChange={(open) => {
          if (!open) setDepositTarget(null);
        }}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
          <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[92vw] max-w-md rounded-3xl bg-card border border-border/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <DialogPrimitive.Title className="text-base font-bold text-foreground flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#00875A]" />
                Deposit Cheque #{depositTarget?.chequeNumber}
              </DialogPrimitive.Title>
              <DialogPrimitive.Close className="p-1.5 rounded-xl text-muted-foreground hover:bg-muted/60">
                <X className="w-4 h-4" />
              </DialogPrimitive.Close>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                Deposit into School Bank Account
              </label>
              <select
                value={depositBankId}
                onChange={(e) => setDepositBankId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
              >
                <option value="">Clearing / Undecided Bank</option>
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bankName} — {b.accountName}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDepositTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-border/60 bg-background text-xs font-semibold text-foreground cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending}
                onClick={handleDepositConfirm}
                className="px-4 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold cursor-pointer"
              >
                {isPending ? "Saving..." : "Confirm Deposit"}
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>

      {/* Bounce Reversal Dialog */}
      <DialogPrimitive.Root
        open={Boolean(bounceTarget)}
        onOpenChange={(open) => {
          if (!open) setBounceTarget(null);
        }}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
          <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[92vw] max-w-md rounded-3xl bg-card border border-border/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <DialogPrimitive.Title className="text-base font-bold text-foreground flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-500" />
                Record Cheque Bounce #{bounceTarget?.chequeNumber}
              </DialogPrimitive.Title>
              <DialogPrimitive.Close className="p-1.5 rounded-xl text-muted-foreground hover:bg-muted/60">
                <X className="w-4 h-4" />
              </DialogPrimitive.Close>
            </div>
            <DialogPrimitive.Description className="text-xs text-muted-foreground">
              Atomically reverses the receipt/voucher in General Ledger, reopens student fee invoices & installments, and posts optional bank charges/penalty.
            </DialogPrimitive.Description>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                  Dishonour Reason *
                </label>
                <input
                  type="text"
                  value={bounceReason}
                  onChange={(e) => setBounceReason(e.target.value)}
                  placeholder="e.g. Insufficient Funds / Signature Mismatch"
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                    Bank Return Charges (5210 ₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="1"
                    value={bankCharges}
                    onChange={(e) => setBankCharges(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono tabular-nums"
                  />
                </div>
                {bounceTarget?.direction === "INWARD_FEE" && (
                  <div>
                    <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                      Student Penalty Invoice (₹)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={penaltyFeeAmount}
                      onChange={(e) => setPenaltyFeeAmount(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono tabular-nums"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBounceTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-border/60 bg-background text-xs font-semibold text-foreground cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending || bounceReason.trim().length < 3}
                onClick={handleBounceConfirm}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {isPending ? "Reversing..." : "Confirm Bounce & Reversal"}
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  );
}
