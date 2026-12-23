export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { RotateCcw } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import { RefundsClient } from "./RefundsClient";

export default async function FeeRefundsPage() {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");

  const data = await serverTrpcQuery<{
    userRole: string;
    refunds: any[];
    bankAccounts: any[];
  }>("fees.getFeeRefundsPage");

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={data.userRole || session.user.role} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
            <RotateCcw className="w-3.5 h-3.5" /> Financial Operations & Payouts
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Fee Refunds & Credit Reversals
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Structured refund request workflow, administrative authorization, and bank payout execution.
          </p>
        </div>

        <QuickActionBar userRole={data.userRole || session.user.role} />
      </div>

      <RefundsClient
        refunds={data.refunds}
        bankAccounts={data.bankAccounts}
        userRole={data.userRole || session.user.role}
      />
    </div>
  );
}
