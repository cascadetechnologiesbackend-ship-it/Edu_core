"use client";

import React, { useState, useTransition } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  Download,
  FilePlus2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  autoMatchBrsAction,
  importBankStatementAction,
  manualMatchBrsAction,
  postBrsAdjustmentAction,
} from "./actions";
import { cn } from "@/lib/utils";

interface BankOption {
  id: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
}

interface StatementItemView {
  id: string;
  statementDate: string;
  reference: string | null;
  description: string;
  amount: string;
  direction: string;
  ledgerTransactionId: string | null;
}

interface UnreconciledLedgerView {
  id: string;
  transactionNumber: string;
  transactionDate: string;
  transactionType: string;
  amount: string;
  description: string | null;
}

interface ContraAccountOption {
  id: string;
  code: string;
  name: string;
  type: string;
}

interface Props {
  basePath: string;
  banks: BankOption[];
  selectedBankId: string;
  statementBalance: string;
  reconciledTotal: string;
  unmatchedStatement: StatementItemView[];
  unreconciledLedger: UnreconciledLedgerView[];
  candidateIdsByStatementItem?: Record<string, string[]> | undefined;
  contraAccounts?: ContraAccountOption[] | undefined;
}

export function BrsClient({
  basePath,
  banks,
  selectedBankId,
  statementBalance,
  reconciledTotal,
  unmatchedStatement,
  unreconciledLedger,
  candidateIdsByStatementItem = {},
  contraAccounts = [],
}: Props) {
  const router = useRouter();
  const [selectedLedgerMap, setSelectedLedgerMap] = useState<Record<string, string>>({});
  const [isPending, startTransition] = useTransition();

  const [adjustTarget, setAdjustTarget] = useState<StatementItemView | null>(null);
  const [contraAccountId, setContraAccountId] = useState("");
  const [adjustNarration, setAdjustNarration] = useState("");

  function openAdjustmentModal(item: StatementItemView) {
    setAdjustTarget(item);
    const defaultCode = item.direction === "DEBIT" ? "5210" : "4100";
    const preferred =
      contraAccounts.find((c) => c.code === defaultCode)?.id ||
      contraAccounts.find((c) =>
        item.direction === "DEBIT" ? c.type === "EXPENSE" : c.type === "REVENUE",
      )?.id ||
      contraAccounts[0]?.id ||
      "";
    setContraAccountId(preferred);
    setAdjustNarration(`BRS Adjustment: ${item.description}`);
  }

  function handleImport(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(async () => {
      const res = await importBankStatementAction(fd);
      if (res.success) {
        toast.success(
          `Imported ${res.importedCount} new statement line(s)${res.skippedCount > 0 ? ` (${res.skippedCount} duplicate skipped)` : ""}.`,
        );
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handleAutoMatch() {
    if (!selectedBankId) return;
    startTransition(async () => {
      const res = await autoMatchBrsAction(selectedBankId);
      if (res.success) {
        const amb = (res as { ambiguousCount?: number }).ambiguousCount || 0;
        toast.success(
          `Auto-matched ${res.matchedCount} transaction(s)${amb > 0 ? ` (${amb} ambiguous items held for manual review)` : ""}.`,
        );
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handleManualMatch(itemId: string) {
    const ledgerId = selectedLedgerMap[itemId];
    if (!ledgerId) return;
    startTransition(async () => {
      const res = await manualMatchBrsAction(itemId, ledgerId);
      if (res.success) {
        toast.success("Statement line reconciled cleanly.");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handlePostAdjustment() {
    if (!adjustTarget || !contraAccountId) return;
    startTransition(async () => {
      const res = await postBrsAdjustmentAction({
        itemId: adjustTarget.id,
        contraAccountId,
        narration: adjustNarration.trim() || undefined,
      });
      if (res.success) {
        toast.success(`Adjusting voucher ${res.voucherNumber} posted & statement line reconciled.`);
        setAdjustTarget(null);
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
            <ArrowLeftRight className="w-3.5 h-3.5" /> Bank Reconciliation (BRS)
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Reconcile Bank Statements
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Import CSV/XLSX passbook lines, auto-match unambiguous entries within ±3 days, resolve ambiguities, or post Bank Charges / Interest vouchers in 1 click.
          </p>
        </div>

        {selectedBankId && (
          <div className="flex flex-wrap gap-2">
            <a
              href={`/api/accounting/export?report=brs&format=csv&bankAccountId=${selectedBankId}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </a>
            <a
              href={`/api/accounting/export?report=brs&format=xlsx&bankAccountId=${selectedBankId}`}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition"
            >
              <Download className="w-3.5 h-3.5" />
              Excel
            </a>
          </div>
        )}
      </div>

      {/* Bank Selector & Summary */}
      <div className="bg-card rounded-2xl border border-border/40 p-4 flex flex-wrap items-center justify-between gap-4">
        <select
          value={selectedBankId}
          onChange={(e) =>
            router.push(`${basePath}/bank-reconciliation?bankAccountId=${e.target.value}` as any)
          }
          className="px-3.5 py-2 rounded-xl border border-border/60 bg-background text-xs font-semibold text-foreground"
        >
          {banks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.bankName} — {b.accountName} ({b.accountNumber})
            </option>
          ))}
        </select>

        <div className="flex flex-wrap gap-6 text-xs font-mono tabular-nums">
          <div>
            <span className="text-muted-foreground font-sans">Statement Net: </span>
            <strong className="text-foreground">
              ₹{Number(statementBalance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </strong>
          </div>
          <div>
            <span className="text-muted-foreground font-sans">Reconciled: </span>
            <strong className="text-[#00875A] dark:text-[#63E6BE]">
              ₹{Number(reconciledTotal).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </strong>
          </div>
          <div>
            <span className="text-muted-foreground font-sans">Pending Items: </span>
            <strong className="text-amber-600 dark:text-amber-400">
              {unmatchedStatement.length}
            </strong>
          </div>
        </div>
      </div>

      {/* Upload & Auto-Match Bar */}
      <form
        onSubmit={handleImport}
        className="bg-card rounded-2xl border border-border/40 p-4 flex flex-wrap items-center gap-3"
      >
        <input type="hidden" name="bankAccountId" value={selectedBankId} />
        <input
          type="file"
          name="file"
          accept=".csv,.xlsx,.xls"
          required
          className="text-xs text-muted-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-muted file:text-foreground hover:file:bg-muted/80"
        />
        <button
          type="submit"
          disabled={isPending || !selectedBankId}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition cursor-pointer disabled:opacity-50"
        >
          <Upload className="w-3.5 h-3.5" />
          Import Statement
        </button>
        <button
          type="button"
          disabled={isPending || !selectedBankId}
          onClick={handleAutoMatch}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition cursor-pointer disabled:opacity-50"
        >
          <Wand2 className="w-3.5 h-3.5" />
          Auto-Match (±3 Days)
        </button>
      </form>

      {/* Unmatched Items Table */}
      <div className="bg-card rounded-2xl border border-border/40 overflow-x-auto shadow-xs">
        <table className="w-full text-xs text-left border-collapse">
          <thead className="bg-muted/40 text-muted-foreground border-b border-border/40 uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3 font-semibold">Date</th>
              <th className="px-4 py-3 font-semibold">Side</th>
              <th className="px-4 py-3 font-semibold">Statement Narration</th>
              <th className="px-4 py-3 font-semibold text-right">Amount</th>
              <th className="px-4 py-3 font-semibold">Match Ledger Entry or Post Adjustment</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {unmatchedStatement.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground">
                  <CheckCircle2 className="w-6 h-6 text-[#00875A] dark:text-[#63E6BE] mx-auto mb-1.5" />
                  All uploaded bank statement lines are reconciled!
                </td>
              </tr>
            ) : (
              unmatchedStatement.map((item) => {
                const candidateIds = candidateIdsByStatementItem[item.id] || [];
                const isAmbiguous = candidateIds.length > 1;
                const prioritizedLedger =
                  candidateIds.length > 0
                    ? [
                        ...unreconciledLedger.filter((l) => candidateIds.includes(l.id)),
                        ...unreconciledLedger.filter((l) => !candidateIds.includes(l.id)),
                      ]
                    : unreconciledLedger;

                return (
                  <tr key={item.id} className="hover:bg-muted/20">
                    <td className="px-4 py-3 font-mono tabular-nums text-muted-foreground whitespace-nowrap">
                      {item.statementDate}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded-full text-[10px] font-semibold",
                          item.direction === "CREDIT"
                            ? "bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE]"
                            : "bg-rose-500/10 text-rose-600 dark:text-rose-400",
                        )}
                      >
                        {item.direction}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-foreground">{item.description}</div>
                      {item.reference && (
                        <div className="text-[10px] font-mono text-muted-foreground">
                          Ref: {item.reference}
                        </div>
                      )}
                      {isAmbiguous && (
                        <span className="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-400">
                          <AlertCircle className="w-3 h-3" />
                          {candidateIds.length} possible ledger matches — confirm manually
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums font-bold whitespace-nowrap">
                      ₹{Number(item.amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={selectedLedgerMap[item.id] || ""}
                          onChange={(e) =>
                            setSelectedLedgerMap({
                              ...selectedLedgerMap,
                              [item.id]: e.target.value,
                            })
                          }
                          className="px-2.5 py-1.5 rounded-xl border border-border/60 bg-background text-xs max-w-[230px]"
                        >
                          <option value="">Select ledger entry...</option>
                          {prioritizedLedger.map((l) => (
                            <option key={l.id} value={l.id}>
                              {candidateIds.includes(l.id) ? "★ " : ""}
                              {l.transactionDate} • {l.transactionType} ₹{l.amount} • {l.transactionNumber}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={isPending || !selectedLedgerMap[item.id]}
                          onClick={() => handleManualMatch(item.id)}
                          className="px-3 py-1.5 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition cursor-pointer disabled:opacity-40"
                        >
                          Match
                        </button>
                        {contraAccounts.length > 0 && (
                          <button
                            type="button"
                            disabled={isPending}
                            onClick={() => openAdjustmentModal(item)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition cursor-pointer"
                            title="Create & reconcile adjusting voucher (Bank Charges / Interest)"
                          >
                            <FilePlus2 className="w-3.5 h-3.5 text-[#00875A] dark:text-[#63E6BE]" />
                            Adjusting Voucher
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Adjusting Voucher Modal */}
      <DialogPrimitive.Root
        open={Boolean(adjustTarget)}
        onOpenChange={(open) => {
          if (!open) setAdjustTarget(null);
        }}
      >
        <DialogPrimitive.Portal>
          <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm" />
          <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[92vw] max-w-md rounded-3xl bg-card border border-border/40 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <DialogPrimitive.Title className="text-base font-bold text-foreground">
                Post BRS Adjusting Voucher
              </DialogPrimitive.Title>
              <DialogPrimitive.Close className="p-1.5 rounded-xl text-muted-foreground hover:bg-muted/60">
                <X className="w-4 h-4" />
              </DialogPrimitive.Close>
            </div>
            <DialogPrimitive.Description className="text-xs text-muted-foreground">
              Creates a balanced {adjustTarget?.direction === "CREDIT" ? "RECEIPT (Dr Bank / Cr Head)" : "PAYMENT (Dr Head / Cr Bank)"} for ₹{adjustTarget?.amount} on {adjustTarget?.statementDate} and reconciles this passbook line.
            </DialogPrimitive.Description>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                  Contra Ledger Account *
                </label>
                <select
                  value={contraAccountId}
                  onChange={(e) => setContraAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
                >
                  {contraAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.code} — {acc.name} ({acc.type})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                  Voucher Narration
                </label>
                <input
                  type="text"
                  value={adjustNarration}
                  onChange={(e) => setAdjustNarration(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-3.5 py-2 rounded-xl border border-border/60 bg-background text-xs font-semibold text-foreground cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPending || !contraAccountId}
                onClick={handlePostAdjustment}
                className="px-4 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
              >
                {isPending ? "Posting..." : "Post & Reconcile"}
              </button>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>
    </div>
  );
}
