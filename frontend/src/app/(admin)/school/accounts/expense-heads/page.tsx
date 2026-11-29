export const dynamic = "force-dynamic";

import { withTenant } from "@/db";
import { expenseHeads } from "@/db/schema";
import { eq, desc } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { TrendingDown, Plus, CheckCircle2, XCircle } from "lucide-react";
import { createExpenseHead, toggleExpenseHeadStatus } from "./actions";

export default async function ExpenseHeadsPage() {
  const session = await auth();
  if (!session?.user?.schoolId) redirect("/login");

  const access = assertRouteAccess(session.user.role, "/school/accounts/expense-heads", {
    id: session.user.id,
    email: session.user.email ?? undefined,
    schoolId: session.user.schoolId,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const schoolId = session.user.schoolId;

  const heads = await withTenant(schoolId, (tx) =>
    tx.query.expenseHeads.findMany({
      where: eq(expenseHeads.schoolId, schoolId),
      with: {
        vouchers: true,
      },
      orderBy: [desc(expenseHeads.createdAt)],
    }),
  );

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="accounts" />

      {/* Header Banner */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-2xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
            <TrendingDown className="w-3.5 h-3.5" /> Chart of Accounts
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Operational Expense Heads
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Setup expense line-items for salary payments, utilities, building repairs, lab chemicals, stationery, and event management.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* New Expense Head Form */}
        <div className="bg-card p-6 rounded-2xl border border-border/40 shadow-sm space-y-4">
          <div className="flex items-center gap-2 border-b border-border/40 pb-3">
            <Plus className="w-5 h-5 text-rose-600" />
            <h2 className="text-base font-bold text-foreground">
              Create Expense Head
            </h2>
          </div>

          <form
            action={async (formData) => {
              "use server";
              await createExpenseHead(formData);
            }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Expense Head Name *
              </label>
              <input
                type="text"
                name="name"
                placeholder="e.g. Electricity & Power, Lab Consumables"
                required
                className="w-full text-xs rounded-xl border border-border/40 bg-card px-3 py-2.5 text-foreground focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Account Code
              </label>
              <input
                type="text"
                name="code"
                placeholder="e.g. EXP-UTIL-01"
                className="w-full text-xs rounded-xl border border-border/40 bg-card px-3 py-2.5 text-foreground uppercase font-mono focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-foreground">
                Description / Classification
              </label>
              <textarea
                name="description"
                rows={3}
                placeholder="e.g. Recurring utility bills, power supply, generator diesel expenses"
                className="w-full text-xs rounded-xl border border-border/40 bg-card p-3 text-foreground focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs shadow-sm transition"
            >
              <Plus className="w-4 h-4" /> Save Expense Head
            </button>
          </form>
        </div>

        {/* Existing Expense Heads Table */}
        <div className="lg:col-span-2 bg-card rounded-2xl border border-border/40 shadow-sm overflow-hidden flex flex-col">
          <div className="p-6 border-b border-border/40">
            <h3 className="text-base font-bold text-foreground">
              Configured Expense Categories ({heads.length})
            </h3>
            <p className="text-xs text-muted-foreground mt-1">
              Active ledger categories used when generating operational expense vouchers.
            </p>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-muted/40 border-b border-border/40 text-muted-foreground uppercase tracking-wider font-semibold">
                  <th className="py-3 px-4">Head Name</th>
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Description</th>
                  <th className="py-3 px-4 text-center">Vouchers</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/40 text-foreground">
                {heads.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-muted-foreground">
                      No expense heads defined yet. Add categories to track institutional disbursements.
                    </td>
                  </tr>
                ) : (
                  heads.map((h) => (
                    <tr key={h.id} className="hover:bg-muted/40">
                      <td className="py-3 px-4 font-bold text-foreground">
                        {h.name}
                      </td>
                      <td className="py-3 px-4 font-mono text-rose-600 dark:text-rose-400 font-semibold">
                        {h.code || "—"}
                      </td>
                      <td className="py-3 px-4 text-muted-foreground max-w-xs truncate">
                        {h.description || "—"}
                      </td>
                      <td className="py-3 px-4 text-center font-mono font-semibold text-foreground">
                        {h.vouchers?.length || 0}
                      </td>
                      <td className="py-3 px-4 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                            h.isActive
                              ? "bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400 border-rose-200 dark:border-rose-800"
                              : "bg-muted/60 text-gray-500 border-border/40"
                          }`}
                        >
                          {h.isActive ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <form
                          action={async () => {
                            "use server";
                            await toggleExpenseHeadStatus(h.id, !h.isActive);
                          }}
                        >
                          <button
                            type="submit"
                            className="text-[11px] font-semibold text-gray-500 hover:text-gray-900 dark:hover:text-white underline"
                          >
                            {h.isActive ? "Disable" : "Enable"}
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
