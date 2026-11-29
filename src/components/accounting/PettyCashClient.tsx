"use client";

import React, { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowDownRight,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  Plus,
  RefreshCw,
  Settings,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import {
  recordPettyCashExpenseAction,
  replenishPettyCashAction,
  updatePettyCashSettingsAction,
} from "./actions";
import { cn } from "@/lib/utils";

interface Props {
  basePath: string;
  imprest: {
    id: string;
    custodianName: string;
    coaAccountId: string;
    floatLimit: string;
    currentBalance: string;
    lastReplenishedAt: string | null;
  };
  bankAccounts: Array<{
    id: string;
    bankName: string;
    accountName: string;
    currentBalance: string;
  }>;
  expenseAccounts: Array<{
    id: string;
    code: string;
    name: string;
  }>;
  costCentres: Array<{
    id: string;
    code: string;
    name: string;
  }>;
  recentEntries: Array<{
    id: string;
    transactionNumber: string;
    transactionDate: string;
    side: "RECEIPT" | "PAYMENT";
    amount: string;
    description: string;
  }>;
  canMutate: boolean;
  canConfigureFloat: boolean;
}

const DENOMINATIONS = [500, 200, 100, 50, 20, 10, 5, 2, 1] as const;

export function PettyCashClient({
  basePath,
  imprest,
  bankAccounts,
  expenseAccounts,
  costCentres,
  recentEntries,
  canMutate,
  canConfigureFloat,
}: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [activeTab, setActiveTab] = useState<"EXPENSE" | "REPLENISH" | "COUNT" | "SETTINGS">("EXPENSE");

  // Expense form
  const [expenseAccountId, setExpenseAccountId] = useState(expenseAccounts[0]?.id || "");
  const [costCentreId, setCostCentreId] = useState("");
  const [expAmount, setExpAmount] = useState("");
  const [payeeName, setPayeeName] = useState("");
  const [billRef, setBillRef] = useState("");
  const [expDate, setExpDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expNarration, setExpNarration] = useState("");

  // Replenish form
  const [repBankId, setRepBankId] = useState(bankAccounts[0]?.id || "");
  const [repAmount, setRepAmount] = useState(() => {
    const gap = Math.max(0, Number(imprest.floatLimit) - Number(imprest.currentBalance));
    return gap > 0 ? String(gap) : "5000";
  });
  const [repDate, setRepDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [repNarration, setRepNarration] = useState("");

  // Settings form
  const [floatLimitInput, setFloatLimitInput] = useState(imprest.floatLimit);
  const [custodianInput, setCustodianInput] = useState(imprest.custodianName);

  // Physical Cash Denomination Calculator
  const [counts, setCounts] = useState<Record<number, string>>({
    500: "0",
    200: "0",
    100: "0",
    50: "0",
    20: "0",
    10: "0",
    5: "0",
    2: "0",
    1: "0",
  });

  const physicalTotal = useMemo(() => {
    return DENOMINATIONS.reduce((sum, denom) => {
      const qty = Math.max(0, Math.floor(Number(counts[denom] || 0)));
      return sum + denom * qty;
    }, 0);
  }, [counts]);

  const systemBalance = Number(imprest.currentBalance || 0);
  const variance = physicalTotal - systemBalance;

  function handleRecordExpense(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await recordPettyCashExpenseAction({
        expenseAccountId,
        amount: Number(expAmount),
        payeeName,
        billReference: billRef || undefined,
        costCentreId: costCentreId || undefined,
        voucherDate: expDate,
        narration: expNarration,
      });
      if (res.success) {
        toast.success(`Petty cash payment posted (${res.voucherNumber}). Balance: ₹${res.newBalance}`);
        setExpAmount("");
        setPayeeName("");
        setBillRef("");
        setExpNarration("");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handleReplenish(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await replenishPettyCashAction({
        bankAccountId: repBankId,
        amount: Number(repAmount),
        voucherDate: repDate,
        narration: repNarration || undefined,
      });
      if (res.success) {
        toast.success(`Imprest replenished (${res.voucherNumber}). New Balance: ₹${res.newBalance}`);
        setRepNarration("");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await updatePettyCashSettingsAction({
        floatLimit: Number(floatLimitInput),
        custodianName: custodianInput,
      });
      if (res.success) {
        toast.success("Petty cash imprest float settings updated.");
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
            <Wallet className="w-3.5 h-3.5" /> COA 1005 • Imprest Float Control
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Petty Cash Imprest & Cashbox Verification
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Custodian: <strong className="text-foreground">{imprest.custodianName}</strong> • Small cash expenses, bank replenishment Contra, and physical note denomination closing.
          </p>
        </div>

        <Link
          href={`${basePath}/ledgers/${imprest.coaAccountId}` as any}
          className="inline-flex items-center px-3.5 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted/60 text-xs font-semibold text-foreground transition"
        >
          View Ledger 1005
        </Link>
      </div>

      {/* Imprest KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-card p-4 rounded-2xl border border-border/40 shadow-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Current Petty Cash Balance
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-[#00875A] dark:text-[#63E6BE] mt-1">
            ₹{systemBalance.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-card p-4 rounded-2xl border border-border/40 shadow-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Approved Float Ceiling
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-foreground mt-1">
            ₹{Number(imprest.floatLimit).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-card p-4 rounded-2xl border border-border/40 shadow-xs">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Replenishment Needed to Float
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1">
            ₹
            {Math.max(0, Number(imprest.floatLimit) - systemBalance).toLocaleString("en-IN", {
              minimumFractionDigits: 2,
            })}
          </div>
        </div>
      </div>

      {/* Segmented Control */}
      <div className="flex flex-wrap gap-2 bg-card p-2 rounded-2xl border border-border/40">
        {[
          { key: "EXPENSE" as const, label: "Record Cash Expense", icon: Plus },
          { key: "REPLENISH" as const, label: "Replenish from Bank (Contra)", icon: RefreshCw },
          { key: "COUNT" as const, label: "Denomination Closing Tally", icon: Calculator },
          ...(canConfigureFloat
            ? [{ key: "SETTINGS" as const, label: "Float Settings", icon: Settings }]
            : []),
        ].map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveTab(item.key)}
              className={cn(
                "inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer",
                active
                  ? "bg-[#00875A] text-white"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/50",
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Expense Tab */}
      {activeTab === "EXPENSE" && (
        <form
          onSubmit={handleRecordExpense}
          className="bg-card p-5 rounded-2xl border border-border/40 shadow-xs space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                Expense Account *
              </label>
              <select
                required
                value={expenseAccountId}
                onChange={(e) => setExpenseAccountId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
              >
                {expenseAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                Amount (₹) *
              </label>
              <input
                type="number"
                required
                min="1"
                step="0.01"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                placeholder="e.g. 350.00"
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                Voucher Date *
              </label>
              <input
                type="date"
                required
                value={expDate}
                onChange={(e) => setExpDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                Payee Name *
              </label>
              <input
                type="text"
                required
                value={payeeName}
                onChange={(e) => setPayeeName(e.target.value)}
                placeholder="e.g. Ramesh Stationery / Courier"
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                Bill / Cash Memo Ref
              </label>
              <input
                type="text"
                value={billRef}
                onChange={(e) => setBillRef(e.target.value)}
                placeholder="Optional memo #"
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                Cost Centre
              </label>
              <select
                value={costCentreId}
                onChange={(e) => setCostCentreId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
              >
                <option value="">General</option>
                {costCentres.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
              Narration *
            </label>
            <input
              type="text"
              required
              minLength={3}
              value={expNarration}
              onChange={(e) => setExpNarration(e.target.value)}
              placeholder="Being office stationery / postage / tea refreshments"
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={!canMutate || isPending || !expenseAccountId}
            className="px-4 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition disabled:opacity-50 cursor-pointer"
          >
            {isPending ? "Posting..." : "Post Petty Cash Payment"}
          </button>
        </form>
      )}

      {/* Replenish Tab */}
      {activeTab === "REPLENISH" && (
        <form
          onSubmit={handleReplenish}
          className="bg-card p-5 rounded-2xl border border-border/40 shadow-xs space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                Source Bank Account *
              </label>
              <select
                required
                value={repBankId}
                onChange={(e) => setRepBankId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs text-foreground"
              >
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bankName} — {b.accountName} (₹{Number(b.currentBalance).toLocaleString("en-IN")})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                Replenishment Amount (₹) *
              </label>
              <input
                type="number"
                required
                min="1"
                step="0.01"
                value={repAmount}
                onChange={(e) => setRepAmount(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
                Transfer Date *
              </label>
              <input
                type="date"
                required
                value={repDate}
                onChange={(e) => setRepDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
              Narration
            </label>
            <input
              type="text"
              value={repNarration}
              onChange={(e) => setRepNarration(e.target.value)}
              placeholder="ATM / Self cheque withdrawal to top-up petty cash imprest"
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={!canMutate || isPending || !repBankId}
            className="px-4 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition disabled:opacity-50 cursor-pointer"
          >
            {isPending ? "Posting Contra..." : "Post Bank -> Petty Cash Contra"}
          </button>
        </form>
      )}

      {/* Denomination Closing Calculator */}
      {activeTab === "COUNT" && (
        <div className="bg-card p-5 rounded-2xl border border-border/40 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-foreground">
                Physical Cashbox Denomination Closing
              </h2>
              <p className="text-xs text-muted-foreground">
                Count physical currency notes & coins and verify against GL 1005 closing balance.
              </p>
            </div>
            <div className="text-right font-mono tabular-nums">
              <div className="text-xs text-muted-foreground">Physical Cash Count</div>
              <div className="text-lg font-bold text-foreground">
                ₹{physicalTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
              </div>
              <div
                className={cn(
                  "text-xs font-bold inline-flex items-center gap-1",
                  Math.abs(variance) < 0.01
                    ? "text-[#00875A] dark:text-[#63E6BE]"
                    : "text-rose-600 dark:text-rose-400",
                )}
              >
                {Math.abs(variance) < 0.01 && <CheckCircle2 className="w-3.5 h-3.5" />}
                {Math.abs(variance) < 0.01
                  ? "TALLIED WITH LEDGER 1005"
                  : `Variance: ${variance >= 0 ? "+" : "-"}₹${Math.abs(variance).toFixed(2)}`}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {DENOMINATIONS.map((denom) => {
              const qty = Math.max(0, Math.floor(Number(counts[denom] || 0)));
              return (
                <div
                  key={denom}
                  className="p-3 rounded-xl border border-border/40 bg-muted/20 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs font-mono font-bold">
                    <span>₹{denom}</span>
                    <span className="text-muted-foreground">
                      = ₹{(denom * qty).toLocaleString("en-IN")}
                    </span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={counts[denom]}
                    onChange={(e) =>
                      setCounts((prev) => ({ ...prev, [denom]: e.target.value }))
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-border/60 bg-background text-xs font-mono tabular-nums"
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Float Settings */}
      {activeTab === "SETTINGS" && canConfigureFloat && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-card p-5 rounded-2xl border border-border/40 shadow-xs grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
        >
          <div>
            <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
              Custodian Name *
            </label>
            <input
              type="text"
              required
              value={custodianInput}
              onChange={(e) => setCustodianInput(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold uppercase text-muted-foreground mb-1">
              Float Ceiling (₹) *
            </label>
            <input
              type="number"
              required
              min="0"
              step="100"
              value={floatLimitInput}
              onChange={(e) => setFloatLimitInput(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-xs font-mono tabular-nums"
            />
          </div>
          <button
            type="submit"
            disabled={isPending}
            className="px-4 py-2 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-xs font-semibold transition cursor-pointer"
          >
            {isPending ? "Saving..." : "Update Float Policy"}
          </button>
        </form>
      )}

      {/* Recent Ledger Entries for 1005 */}
      <div className="bg-card rounded-2xl border border-border/40 overflow-x-auto shadow-xs">
        <div className="px-4 py-3 border-b border-border/40 font-semibold text-xs text-foreground">
          Recent Petty Cash Ledger Movements (COA 1005)
        </div>
        <table className="w-full text-xs text-left border-collapse">
          <thead className="bg-muted/40 text-muted-foreground border-b border-border/40 uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3 font-semibold">Date</th>
              <th className="px-4 py-3 font-semibold">Txn #</th>
              <th className="px-4 py-3 font-semibold">Type</th>
              <th className="px-4 py-3 font-semibold">Description</th>
              <th className="px-4 py-3 font-semibold text-right">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {recentEntries.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                  No petty cash movements logged yet. Replenish from Bank to begin.
                </td>
              </tr>
            ) : (
              recentEntries.map((entry) => (
                <tr key={entry.id} className="hover:bg-muted/20">
                  <td className="px-4 py-2.5 font-mono tabular-nums text-muted-foreground">
                    {entry.transactionDate}
                  </td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-foreground">
                    {entry.transactionNumber}
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold",
                        entry.side === "RECEIPT"
                          ? "bg-emerald-500/10 text-[#00875A] dark:text-[#63E6BE]"
                          : "bg-rose-500/10 text-rose-600 dark:text-rose-400",
                      )}
                    >
                      {entry.side === "RECEIPT" ? (
                        <ArrowDownRight className="w-3 h-3" />
                      ) : (
                        <ArrowUpRight className="w-3 h-3" />
                      )}
                      {entry.side}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-foreground">{entry.description}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums font-bold">
                    {entry.side === "RECEIPT" ? "+" : "-"}₹
                    {Number(entry.amount).toLocaleString("en-IN", {
                      minimumFractionDigits: 2,
                    })}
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
