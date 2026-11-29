"use client";

import React, { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PieChart, Plus, Trash2, Download, X } from "lucide-react";
import { toast } from "sonner";
import { upsertBudgetAction, deleteBudgetAction } from "./actions";
import { cn } from "@/lib/utils";

interface BudgetRow {
  accountId: string;
  code: string;
  name: string;
  type: string;
  budgetAmount: string;
  actualAmount: string;
  variance: string;
}

interface Props {
  basePath: string;
  academicYears: Array<{ id: string; label: string; isActive: boolean }>;
  selectedAcademicYearId: string;
  accounts: Array<{ id: string; code: string; name: string; type: string }>;
  variance: {
    rows: BudgetRow[];
    totalBudget: string;
    totalActual: string;
    totalVariance: string;
  };
  canMutate: boolean;
}

export function BudgetsClient({
  basePath,
  academicYears,
  selectedAcademicYearId,
  accounts,
  variance,
  canMutate,
}: Props) {
  const router = useRouter();
  const [modalOpen, setModalOpen] = useState(false);
  const [accountId, setAccountId] = useState(() => accounts[0]?.id || "");
  const [budgetAmount, setBudgetAmount] = useState("");
  const [isPending, startTransition] = useTransition();

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedAcademicYearId) {
      toast.error("Select an academic session first");
      return;
    }
    startTransition(async () => {
      const res = await upsertBudgetAction({
        academicYearId: selectedAcademicYearId,
        accountId,
        budgetAmount: Number(budgetAmount || 0),
      });
      if (res.success) {
        toast.success("Budget allocation saved");
        setModalOpen(false);
        setBudgetAmount("");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <div className="space-y-6">
      <div className="bg-card border border-border/40 rounded-2xl p-6 shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#00875A]/10 text-[#00875A] dark:text-[#63E6BE] border border-[#00875A]/20">
            <PieChart className="w-3.5 h-3.5" />
            Budgets &amp; Variance Controls
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Annual Department &amp; Ledger Budgets
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Set approved limits per Chart of Accounts ledger and monitor live utilization against GL actuals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedAcademicYearId}
            onChange={(e) =>
              router.push(`${basePath}/budgets?ayId=${encodeURIComponent(e.target.value)}` as any)
            }
            className="px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-medium"
          >
            {academicYears.map((y) => (
              <option key={y.id} value={y.id}>
                {y.label} {y.isActive ? "(Active)" : ""}
              </option>
            ))}
          </select>

          <a
            href={`/api/accounting/export?report=budget&format=csv`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border/60 bg-background hover:bg-muted text-xs font-semibold"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </a>

          {canMutate && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-sm font-semibold"
            >
              <Plus className="w-4 h-4" />
              <span>Set Budget Limit</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-card border border-border/40 rounded-2xl p-5 shadow-sm">
          <div className="text-xs text-muted-foreground font-medium">Total Approved Budget</div>
          <div className="text-2xl font-bold text-foreground font-mono tabular-nums mt-1">
            ₹{Number(variance.totalBudget).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-card border border-border/40 rounded-2xl p-5 shadow-sm">
          <div className="text-xs text-muted-foreground font-medium">GL Actuals (Session YTD)</div>
          <div className="text-2xl font-bold text-foreground font-mono tabular-nums mt-1">
            ₹{Number(variance.totalActual).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
        </div>
        <div className="bg-card border border-border/40 rounded-2xl p-5 shadow-sm">
          <div className="text-xs text-muted-foreground font-medium">Remaining Variance</div>
          <div
            className={cn(
              "text-2xl font-bold font-mono tabular-nums mt-1",
              Number(variance.totalVariance) >= 0
                ? "text-[#248A3D] dark:text-[#30D158]"
                : "text-rose-600 dark:text-rose-400",
            )}
          >
            ₹{Number(variance.totalVariance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
        </div>
      </div>

      {/* Allocation & Variance Table */}
      <div className="bg-card border border-border/40 rounded-2xl overflow-x-auto shadow-sm">
        <table className="w-full text-sm text-left">
          <thead className="bg-muted/40 text-muted-foreground border-b border-border/40 text-xs uppercase tracking-wider">
            <tr>
              <th className="px-4 py-3 font-semibold">Ledger Account</th>
              <th className="px-4 py-3 font-semibold text-right">Approved Budget</th>
              <th className="px-4 py-3 font-semibold text-right">Actual Spent / Earned</th>
              <th className="px-4 py-3 font-semibold">Utilization</th>
              <th className="px-4 py-3 font-semibold text-right">Variance</th>
              {canMutate && <th className="px-4 py-3 font-semibold text-right">Remove</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/40">
            {variance.rows.length === 0 ? (
              <tr>
                <td colSpan={canMutate ? 6 : 5} className="px-4 py-10 text-center text-muted-foreground">
                  No ledger budgets set for this session.
                </td>
              </tr>
            ) : (
              variance.rows.map((r) => {
                const bud = Number(r.budgetAmount || 0);
                const act = Number(r.actualAmount || 0);
                const pct = bud > 0 ? Math.min(150, Math.round((act / bud) * 100)) : 0;
                const over = Number(r.variance) < 0;
                return (
                  <tr key={r.accountId} className="hover:bg-muted/25">
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs text-muted-foreground mr-2">{r.code}</span>
                      <span className="font-semibold text-foreground">{r.name}</span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      ₹{bud.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      ₹{act.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 min-w-[160px]">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-2 rounded-full bg-muted overflow-hidden">
                          <div
                            className={cn(
                              "h-full rounded-full transition-all",
                              over ? "bg-rose-500" : pct > 80 ? "bg-amber-500" : "bg-[#00875A]",
                            )}
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                        <span className="text-xs font-mono tabular-nums text-muted-foreground w-10 text-right">
                          {pct}%
                        </span>
                      </div>
                    </td>
                    <td
                      className={cn(
                        "px-4 py-3 text-right font-mono tabular-nums font-semibold",
                        over ? "text-rose-600 dark:text-rose-400" : "text-[#248A3D] dark:text-[#30D158]",
                      )}
                    >
                      ₹{Number(r.variance).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </td>
                    {canMutate && (
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={() =>
                            startTransition(async () => {
                              const res = await deleteBudgetAction(
                                selectedAcademicYearId,
                                r.accountId,
                              );
                              if (res.success) {
                                toast.success("Budget removed");
                                router.refresh();
                              } else toast.error(res.error);
                            })
                          }
                          className="p-1.5 rounded-lg border border-border/60 hover:bg-rose-50 dark:hover:bg-rose-950/30 text-rose-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="w-full max-w-md bg-card border border-border/50 rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-border/40 flex items-center justify-between">
              <h2 className="text-lg font-bold">Set Budget Allocation</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 rounded-lg hover:bg-muted">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1">Ledger Account</label>
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {a.name} ({a.type})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Annual Approved Limit (INR)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  value={budgetAmount}
                  onChange={(e) => setBudgetAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl border border-border/60 text-sm">
                  Cancel
                </button>
                <button type="submit" disabled={isPending} className="px-5 py-2 rounded-xl bg-[#00875A] text-white text-sm font-semibold">
                  {isPending ? "Saving..." : "Save Budget"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
