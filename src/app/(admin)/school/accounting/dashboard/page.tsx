export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import {
  AccountsDashboardClient,
  PendingExpenseItem,
  BankVaultItem,
  LedgerJournalItem,
} from "./AccountsDashboardClient";
import { BookOpen } from "lucide-react";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";

interface AccountsDashboardPayload {
  userRole: string;
  activeSchool: { id: string; name: string };
  summary: {
    totalFeeInflow: number;
    totalNonFeeInflow: number;
    totalInflow: number;
    totalOutflow: number;
    netCashFlow: number;
    totalTreasury: number;
    mappedBanks: BankVaultItem[];
    asOf: string;
  };
  pendingExpenses: PendingExpenseItem[];
  pendingExpensesTotal: number;
  pendingExpensesCount: number;
  mappedLedger: LedgerJournalItem[];
}

export default async function AccountsDashboardPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const data = await withDataPhaseTiming("/school/accounting/dashboard", async () => {
    return await serverTrpcQuery<AccountsDashboardPayload | null>(
      "accounting.getAccountsDashboard",
    );
  });

  if (!data) return <div>School not found</div>;

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="accounts" />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-2xl border border-border/40 shadow-xs">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
            <BookOpen className="w-3.5 h-3.5" /> General Ledger & Treasury
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Institutional Accounts Command Hub
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Real-time cash flow, bank ledger balances, voucher verification, and double-entry trail.
          </p>
        </div>

        <QuickActionBar userRole={data.userRole} />
      </div>

      <AccountsDashboardClient
        totalTreasury={data.summary.totalTreasury}
        totalInflow={data.summary.totalInflow}
        totalFeeInflow={data.summary.totalFeeInflow}
        totalNonFeeInflow={data.summary.totalNonFeeInflow}
        totalOutflow={data.summary.totalOutflow}
        netCashFlow={data.summary.netCashFlow}
        pendingExpensesCount={data.pendingExpensesCount}
        pendingExpensesTotal={data.pendingExpensesTotal}
        pendingExpenses={data.pendingExpenses}
        banks={data.summary.mappedBanks}
        ledgerEntries={data.mappedLedger}
        userRole={data.userRole}
        asOf={data.summary.asOf}
      />
    </div>
  );
}
