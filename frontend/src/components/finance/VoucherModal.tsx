"use client";

import React, { useState, useEffect } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import {
  X,
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { createIncomeVoucher } from "@/app/(admin)/school/accounts/incomes/actions";
import { createExpenseVoucher } from "@/app/(admin)/school/accounts/expenses/actions";
import { getQuickVoucherFormOptionsAction } from "@/components/accounting/actions";

export interface VoucherModalProps {
  open: boolean;
  onOpenChange?: ((open: boolean) => void) | undefined;
  onClose?: (() => void) | undefined;
  type?: "INCOME" | "EXPENSE" | undefined;
  isIncome?: boolean | undefined;
  heads?: Array<{ id: string; name: string }> | undefined;
  bankAccounts?: Array<{
    id: string;
    bankName: string;
    accountName: string;
    accountNumber?: string | undefined;
  }> | undefined;
  onSuccess?: (() => void) | undefined;
}

const PAYMENT_MODES = ["CASH", "UPI", "NEFT", "IMPS", "CHEQUE", "CARD"] as const;

export function VoucherModal({
  open,
  onOpenChange,
  onClose,
  type = "INCOME",
  isIncome: isIncomeProp,
  heads: headsProp,
  bankAccounts: bankAccountsProp,
  onSuccess,
}: VoucherModalProps) {
  const [selectedKind, setSelectedKind] = useState<"INCOME" | "EXPENSE">(
    isIncomeProp !== undefined ? (isIncomeProp ? "INCOME" : "EXPENSE") : type,
  );
  const isIncome =
    isIncomeProp !== undefined ? isIncomeProp : selectedKind === "INCOME";

  const [fetchedIncomes, setFetchedIncomes] = useState<Array<{ id: string; name: string }>>([]);
  const [fetchedExpenses, setFetchedExpenses] = useState<Array<{ id: string; name: string }>>([]);
  const [fetchedBanks, setFetchedBanks] = useState<
    Array<{ id: string; bankName: string; accountName: string; accountNumber: string }>
  >([]);
  const [loadingOptions, setLoadingOptions] = useState(false);

  const [headId, setHeadId] = useState("");
  const [amount, setAmount] = useState("");
  const [paymentMode, setPaymentMode] = useState("CASH");
  const [bankAccountId, setBankAccountId] = useState("CASH");
  const [partyName, setPartyName] = useState("");
  const [transactionReference, setTransactionReference] = useState("");
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [remarks, setRemarks] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isIncomeProp !== undefined) {
      setSelectedKind(isIncomeProp ? "INCOME" : "EXPENSE");
    } else {
      setSelectedKind(type);
    }
  }, [isIncomeProp, type]);

  useEffect(() => {
    if (!open) return;
    if (headsProp && headsProp.length > 0 && bankAccountsProp) return;
    let active = true;
    setLoadingOptions(true);
    getQuickVoucherFormOptionsAction()
      .then((res) => {
        if (!active || !res.success) return;
        setFetchedIncomes(res.incomes);
        setFetchedExpenses(res.expenses);
        setFetchedBanks(res.banks);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingOptions(false);
      });
    return () => {
      active = false;
    };
  }, [open, headsProp, bankAccountsProp]);

  const activeHeads =
    headsProp && headsProp.length > 0
      ? headsProp
      : isIncome
        ? fetchedIncomes
        : fetchedExpenses;

  const activeBanks =
    bankAccountsProp && bankAccountsProp.length > 0
      ? bankAccountsProp
      : fetchedBanks;

  useEffect(() => {
    if (!open) return;
    const modeKey = isIncome ? "INCOME" : "EXPENSE";
    try {
      const lastMode = localStorage.getItem(`edu_last_voucher_mode_${modeKey}`);
      const lastBank = localStorage.getItem(`edu_last_voucher_bank_${modeKey}`);
      if (lastMode) setPaymentMode(lastMode);
      if (lastBank) setBankAccountId(lastBank);
    } catch {
      // Ignore storage access restriction
    }
  }, [open, isIncome]);

  useEffect(() => {
    if (!open) return;
    if (activeHeads.length === 0) {
      setHeadId("");
      return;
    }
    if (!headId || !activeHeads.some((h) => h.id === headId)) {
      setHeadId(activeHeads[0]?.id || "");
    }
  }, [open, activeHeads, headId]);

  const handleClose = () => {
    if (onClose) onClose();
    if (onOpenChange) onOpenChange(false);
  };

  const handleReset = () => {
    setAmount("");
    setPartyName("");
    setTransactionReference("");
    setRemarks("");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmount = parseFloat(amount);
    if (!headId) {
      toast.error(
        `No active ${isIncome ? "income" : "expense"} head configured. Please add one in Accounts Masters first.`,
      );
      return;
    }
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      toast.error("Please enter a valid amount greater than zero.");
      return;
    }

    setSubmitting(true);
    const effectiveBankId = paymentMode === "CASH" || bankAccountId === "CASH" ? "" : bankAccountId;
    const formData = new FormData();
    formData.append(isIncome ? "incomeHeadId" : "expenseHeadId", headId);
    formData.append("amount", parsedAmount.toFixed(2));
    formData.append("paymentMode", paymentMode);
    formData.append("bankAccountId", effectiveBankId);
    formData.append(isIncome ? "paymentSource" : "vendorName", partyName.trim());
    formData.append("transactionReference", transactionReference.trim());
    formData.append("entryDate", entryDate);
    formData.append("remarks", remarks.trim());

    try {
      if (isIncome) {
        const res = await createIncomeVoucher(formData);
        if (res.success) {
          toast.success(`Income Voucher #${res.voucherNumber} created successfully!`);
          try {
            localStorage.setItem("edu_last_voucher_mode_INCOME", paymentMode);
            localStorage.setItem("edu_last_voucher_bank_INCOME", bankAccountId);
          } catch {
            // ignore
          }
          handleReset();
          handleClose();
          if (onSuccess) onSuccess();
        }
      } else {
        const res = await createExpenseVoucher(formData);
        if (res.success) {
          toast.success(`Expense Voucher #${res.voucherNumber} recorded successfully!`);
          try {
            localStorage.setItem("edu_last_voucher_mode_EXPENSE", paymentMode);
            localStorage.setItem("edu_last_voucher_bank_EXPENSE", bankAccountId);
          } catch {
            // ignore
          }
          handleReset();
          handleClose();
          if (onSuccess) onSuccess();
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create voucher");
    } finally {
      setSubmitting(false);
    }
  };

  const formattedAmount =
    parseFloat(amount || "0") > 0
      ? parseFloat(amount).toLocaleString("en-IN", { minimumFractionDigits: 2 })
      : "0.00";
  const selectedHeadName =
    activeHeads.find((h) => h.id === headId)?.name || "Selected Head";
  const selectedBankLabel =
    paymentMode === "CASH" || bankAccountId === "CASH"
      ? "Cash-in-Hand"
      : activeBanks.find((b) => b.id === bankAccountId)?.bankName || "Bank Account";

  return (
    <DialogPrimitive.Root
      open={open}
      onOpenChange={(val) => {
        if (!val) handleClose();
        else if (onOpenChange) onOpenChange(val);
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          aria-labelledby="voucher-modal-title"
          aria-describedby="voucher-modal-description"
          className={cn(
            "fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[95vw] max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl bg-card p-6 shadow-2xl border border-border/40 focus:outline-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 duration-200",
          )}
        >
          <div className="flex items-center justify-between pb-3 border-b border-border/40">
            <div className="flex items-center gap-2.5">
              <span
                className={cn(
                  "w-9 h-9 rounded-2xl flex items-center justify-center font-bold",
                  isIncome
                    ? "bg-emerald-500/15 text-[#00875A] dark:text-[#63E6BE]"
                    : "bg-rose-500/15 text-rose-600 dark:text-rose-400",
                )}
              >
                {isIncome ? <ArrowDownRight className="w-5 h-5" /> : <ArrowUpRight className="w-5 h-5" />}
              </span>
              <div>
                <DialogPrimitive.Title
                  id="voucher-modal-title"
                  className="text-base font-bold text-foreground"
                >
                  {isIncome ? "Record Direct Income (F6)" : "Record Expense Voucher (F5)"}
                </DialogPrimitive.Title>
                <DialogPrimitive.Description
                  id="voucher-modal-description"
                  className="text-xs text-muted-foreground"
                >
                  {isIncome
                    ? "Non-fee incoming revenue, donations, or bank interest"
                    : "Operating expenses, vendor payments, or maintenance bills"}
                </DialogPrimitive.Description>
              </div>
            </div>
            <DialogPrimitive.Close className="rounded-xl p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition">
              <X className="w-4 h-4" />
            </DialogPrimitive.Close>
          </div>

          {isIncomeProp === undefined && (
            <div className="mt-4 inline-flex rounded-xl border border-border/40 bg-muted/40 p-1 w-full">
              {(["INCOME", "EXPENSE"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setSelectedKind(k)}
                  className={cn(
                    "flex-1 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer",
                    selectedKind === k
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {k === "INCOME" ? "Receipt / Income (F6)" : "Payment / Expense (F5)"}
                </button>
              ))}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-foreground uppercase mb-1">
                  1. Transaction Date *
                </label>
                <input
                  type="date"
                  required
                  value={entryDate}
                  onChange={(e) => setEntryDate(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-border/40 bg-background text-foreground focus:ring-2 focus:ring-[#00875A]/25 focus:border-[#00875A] font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-foreground uppercase mb-1">
                  2. Payment Mode *
                </label>
                <select
                  value={paymentMode}
                  onChange={(e) => {
                    const nextMode = e.target.value;
                    setPaymentMode(nextMode);
                    if (nextMode === "CASH") {
                      setBankAccountId("CASH");
                    } else if (bankAccountId === "CASH" && activeBanks[0]?.id) {
                      setBankAccountId(activeBanks[0].id);
                    }
                  }}
                  className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-border/40 bg-background text-foreground focus:ring-2 focus:ring-[#00875A]/25 focus:border-[#00875A]"
                >
                  {PAYMENT_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {paymentMode !== "CASH" && (
              <div>
                <label className="block text-xs font-bold text-foreground uppercase mb-1">
                  Bank Account (Contra Ledger)
                </label>
                <div className="relative">
                  <Building2 className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    value={bankAccountId}
                    onChange={(e) => setBankAccountId(e.target.value)}
                    className="w-full min-h-[44px] pl-9 pr-3 py-2 text-sm rounded-xl border border-border/40 bg-background text-foreground focus:ring-2 focus:ring-[#00875A]/25 focus:border-[#00875A]"
                  >
                    <option value="CASH">Cash / Unlinked Bank Clearing</option>
                    {activeBanks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bankName} — {b.accountName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-bold text-foreground uppercase mb-1">
                3. {isIncome ? "Income" : "Expense"} Head *
              </label>
              <select
                required
                value={headId}
                onChange={(e) => setHeadId(e.target.value)}
                disabled={loadingOptions}
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-border/40 bg-background text-foreground focus:ring-2 focus:ring-[#00875A]/25 focus:border-[#00875A]"
              >
                {loadingOptions ? (
                  <option value="">Loading heads...</option>
                ) : activeHeads.length === 0 ? (
                  <option value="">
                    No active {isIncome ? "income" : "expense"} heads configured
                  </option>
                ) : (
                  activeHeads.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-foreground uppercase mb-1">
                  4. Amount (₹) *
                </label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm font-bold">
                    ₹
                  </span>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    placeholder="0.00"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full min-h-[44px] pl-7 pr-3 py-2 text-sm font-bold font-mono tabular-nums text-foreground rounded-xl border border-border/40 bg-background focus:ring-2 focus:ring-[#00875A]/25 focus:border-[#00875A]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-foreground uppercase mb-1">
                  Reference / Cheque / UTR
                </label>
                <input
                  type="text"
                  placeholder="Optional UTR / Chq No"
                  value={transactionReference}
                  onChange={(e) => setTransactionReference(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-mono rounded-xl border border-border/40 bg-background text-foreground focus:ring-2 focus:ring-[#00875A]/25 focus:border-[#00875A]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-foreground uppercase mb-1">
                5. {isIncome ? "Payer / Source *" : "Vendor / Payee *"}
              </label>
              <input
                type="text"
                required
                placeholder={
                  isIncome
                    ? "e.g. Canteen Operator, Alumni Donation, Bank Interest"
                    : "e.g. Apex Science Supplies, Electricity Board"
                }
                value={partyName}
                onChange={(e) => setPartyName(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-border/40 bg-background text-foreground focus:ring-2 focus:ring-[#00875A]/25 focus:border-[#00875A]"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-foreground uppercase mb-1">
                6. Narration / Particulars
              </label>
              <input
                type="text"
                placeholder="Voucher narrative and settlement particulars"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm rounded-xl border border-border/40 bg-background text-foreground focus:ring-2 focus:ring-[#00875A]/25 focus:border-[#00875A]"
              />
            </div>

            <div className="p-3 rounded-2xl bg-muted/40 border border-border/40 text-xs font-mono space-y-1">
              <span className="text-[10px] uppercase font-bold text-muted-foreground block tracking-wider">
                Live Double-Entry Preview
              </span>
              <p className="font-bold text-[#00875A] dark:text-[#63E6BE] tabular-nums">
                {isIncome
                  ? `Dr ${selectedBankLabel} ₹${formattedAmount} — Cr ${selectedHeadName} ₹${formattedAmount}`
                  : `Dr ${selectedHeadName} ₹${formattedAmount} — Cr ${selectedBankLabel} ₹${formattedAmount}`}
              </p>
            </div>

            <div className="pt-2">
              <button
                type="submit"
                disabled={submitting || !headId}
                className={cn(
                  "w-full min-h-[44px] py-3 px-4 rounded-2xl text-white font-bold text-sm shadow-md transition-all active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50",
                  isIncome
                    ? "bg-[#00875A] hover:bg-[#00734D]"
                    : "bg-[#248A3D] hover:bg-[#1f7232] dark:bg-[#30D158] dark:text-black",
                )}
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isIncome ? (
                  <ArrowDownRight className="w-4 h-4" />
                ) : (
                  <ArrowUpRight className="w-4 h-4" />
                )}
                <span>
                  {submitting
                    ? "Posting Voucher to Ledger..."
                    : isIncome
                      ? "Post Income Voucher"
                      : "Post Expense Voucher"}
                </span>
              </button>
            </div>
          </form>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
