export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { ListOrdered } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import { DayBookClient, TransactionRow } from "./DayBookClient";

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams?:
    | Promise<{ method?: string; q?: string; cursor?: string }>
    | { method?: string; q?: string; cursor?: string };
}) {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");

  const resolvedParams = searchParams ? await Promise.resolve(searchParams) : {};
  const data = await serverTrpcQuery<{
    userRole: string;
    schoolName: string;
    mappedTransactions: TransactionRow[];
    totalCollected: number;
    asOf: string;
  } | null>("fees.getTransactionsPage", {
    method: resolvedParams.method,
    q: resolvedParams.q,
    cursor: resolvedParams.cursor,
  });

  if (!data) return <div>School not found</div>;

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={data.userRole || session.user.role} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
            <ListOrdered className="w-3.5 h-3.5" /> Operations & Day Book
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Central Fee Transactions Ledger
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Complete transaction register with official A4 PDF &amp; thermal receipt reprinting, Excel export, and audited reversal guard.
          </p>
        </div>

        <div className="flex items-center gap-4">
          <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/40 rounded-2xl px-5 py-3 text-right">
            <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-400 uppercase">
              Active Collection Total
            </p>
            <p className="text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-300">
              ₹{data.totalCollected.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
            </p>
          </div>

          <QuickActionBar userRole={data.userRole || session.user.role} />
        </div>
      </div>

      <DayBookClient
        transactions={data.mappedTransactions}
        schoolName={data.schoolName}
        userRole={data.userRole || session.user.role}
        activeMethod={resolvedParams.method}
        asOf={data.asOf}
      />
    </div>
  );
}
