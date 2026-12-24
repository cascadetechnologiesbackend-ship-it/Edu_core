export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import { Calculator } from "lucide-react";
import { GatewayOfAccountsCard } from "@/components/accounting/GatewayOfAccountsCard";
import {
  AccountantDashboardClient,
  AccountantDashboardData,
} from "./AccountantDashboardClient";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";

interface AccountantDashboardPayload {
  userRole: string;
  dashboardData: AccountantDashboardData;
  totalRteReceivable: number;
  totalPayables: number;
  mtdIncome: number;
  mtdExpenditure: number;
}

export default async function AccountantDashboardPage({
  searchParams,
}: {
  searchParams: { ayId?: string };
}) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/accountant/dashboard", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const res = await withDataPhaseTiming("/accountant/dashboard", async () => {
    return await serverTrpcQuery<AccountantDashboardPayload | null>(
      "accounting.getAccountantDashboard",
      searchParams.ayId ? { ayId: searchParams.ayId } : {},
    );
  });

  if (!res?.dashboardData) {
    return (
      <div className="p-8 text-center text-muted-foreground">
        School record not found.
      </div>
    );
  }

  const { userRole, dashboardData, totalRteReceivable, totalPayables, mtdIncome, mtdExpenditure } = res;

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={userRole} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#248A3D]/10 text-[#248A3D] dark:text-[#30D158] border border-[#248A3D]/20">
            <Calculator className="w-3.5 h-3.5" /> Operational Accountant Desk
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Daily Counter & Treasury Operations
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Live collections, dues queue, BRS reconciliation backlog, refund requests, and gateway exceptions for {dashboardData.schoolName}.
          </p>
        </div>

        <QuickActionBar userRole={userRole} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-card p-4 rounded-2xl border border-border/40">
        <div>
          <div className="text-xs text-muted-foreground">RTE State Receivables</div>
          <div className="text-base font-bold font-mono tabular-nums">
            ₹{totalRteReceivable.toLocaleString("en-IN")}
          </div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">Vendor Payables</div>
          <div className="text-base font-bold font-mono tabular-nums">
            ₹{totalPayables.toLocaleString("en-IN")}
          </div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">MTD Income / Expense</div>
          <div className="text-base font-bold font-mono tabular-nums">
            ₹{mtdIncome.toLocaleString("en-IN")} / ₹{mtdExpenditure.toLocaleString("en-IN")}
          </div>
        </div>
      </div>

      <GatewayOfAccountsCard basePath="/accountant" userRole={userRole} />

      <AccountantDashboardClient data={dashboardData} />
    </div>
  );
}
