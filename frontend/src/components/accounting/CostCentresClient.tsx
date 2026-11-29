"use client";

import React, { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Layers, Plus, CheckCircle2, XCircle, X } from "lucide-react";
import { toast } from "sonner";
import type { CostCentreSummaryView } from "@schoolmitra/backend/lib/tallyMastersService";
import { createCostCentreAction, toggleCostCentreAction } from "./actions";
import { cn } from "@/lib/utils";

const CATEGORIES = ["DEPARTMENT", "CLASS", "TRANSPORT", "HOSTEL", "EVENT", "CAMPUS"];

interface Props {
  basePath: string;
  costCentres: CostCentreSummaryView[];
  canMutate: boolean;
  canToggle: boolean;
}

export function CostCentresClient({
  basePath,
  costCentres,
  canMutate,
  canToggle,
}: Props) {
  const router = useRouter();
  const [modalOpen, setModalOpen] = useState(false);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState("DEPARTMENT");
  const [isPending, startTransition] = useTransition();

  function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await createCostCentreAction({ code, name, category });
      if (res.success) {
        toast.success(`Cost Centre ${code.toUpperCase()} created`);
        setModalOpen(false);
        setCode("");
        setName("");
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
            <Layers className="w-3.5 h-3.5" />
            Cost Centres &amp; Wings
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Department, Transport, Hostel &amp; Event Cost Centres
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Track revenue and expenditure per wing (Science Lab, Bus Fleet, Sports, Annual Day) cleanly on every voucher line.
          </p>
        </div>

        {canMutate && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#00875A] hover:bg-[#00734D] text-white text-sm font-semibold shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>New Cost Centre</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {costCentres.length === 0 ? (
          <div className="col-span-full bg-card border border-border/40 rounded-2xl p-10 text-center text-sm text-muted-foreground">
            No cost centres configured yet. Add Transport Fleet, Hostel, Primary Wing, or Science Lab to start tracking departmental P&amp;L.
          </div>
        ) : (
          costCentres.map((cc) => {
            const netNum = Number(cc.netSurplus || 0);
            return (
              <div
                key={cc.id}
                className={cn(
                  "bg-card border border-border/40 rounded-2xl p-5 shadow-sm flex flex-col justify-between gap-4",
                  !cc.isActive && "opacity-60",
                )}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded-md bg-muted text-[11px] font-semibold text-muted-foreground">
                      {cc.category}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">{cc.code}</span>
                  </div>
                  <h3 className="text-lg font-bold text-foreground mt-2">{cc.name}</h3>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-border/40 text-xs">
                  <div>
                    <div className="text-muted-foreground">Income</div>
                    <div className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                      ₹{Number(cc.totalIncome).toLocaleString("en-IN")}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Expense</div>
                    <div className="font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                      ₹{Number(cc.totalExpense).toLocaleString("en-IN")}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Net</div>
                    <div
                      className={cn(
                        "font-mono tabular-nums font-bold",
                        netNum >= 0
                          ? "text-[#00875A] dark:text-[#63E6BE]"
                          : "text-rose-600 dark:text-rose-400",
                      )}
                    >
                      ₹{netNum.toLocaleString("en-IN")}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2">
                  <Link
                    href={`${basePath}/vouchers?new=JOURNAL&costCentreId=${encodeURIComponent(cc.id)}` as any}
                    className="text-xs font-semibold text-[#00875A] dark:text-[#63E6BE] hover:underline"
                  >
                    + Post Allocation (F7)
                  </Link>
                  {canToggle && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() =>
                        startTransition(async () => {
                          const res = await toggleCostCentreAction(cc.id, !cc.isActive);
                          if (res.success) router.refresh();
                          else toast.error(res.error);
                        })
                      }
                      className="p-1.5 rounded-lg border border-border/50 hover:bg-muted"
                    >
                      {cc.isActive ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-500" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="w-full max-w-md bg-card border border-border/50 rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-border/40 flex items-center justify-between">
              <h2 className="text-lg font-bold">New Cost Centre</h2>
              <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 rounded-lg hover:bg-muted">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-6 space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1">Code</label>
                <input
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  placeholder="e.g. CC-TRANSPORT"
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Name</label>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. School Bus Fleet Operations"
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Category</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-border/60 bg-background text-sm"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 rounded-xl border border-border/60 text-sm">
                  Cancel
                </button>
                <button type="submit" disabled={isPending} className="px-5 py-2 rounded-xl bg-[#00875A] text-white text-sm font-semibold">
                  {isPending ? "Saving..." : "Create Cost Centre"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
