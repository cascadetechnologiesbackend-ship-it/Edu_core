export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { Globe } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import { ReconciliationClient } from "./ReconciliationClient";

export default async function OnlinePaymentsPage() {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");

  const access = assertRouteAccess(session.user.role, "/school/online-payments", {
    id: session.user.id,
    email: session.user.email ?? undefined,
    schoolId: session.user.schoolId,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await serverTrpcQuery<{
    userRole: string;
    mappedLogs: any[];
  }>("fees.getOnlinePaymentsPage");

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={data.userRole || session.user.role} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
            <Globe className="w-3.5 h-3.5" /> Payment Gateway & Settlement
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Online Payments & Gateway Reconciliation
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Inspect Razorpay order webhooks, sync pending gateway captures, and verify accounting ledger postings.
          </p>
        </div>

        <QuickActionBar userRole={data.userRole || session.user.role} />
      </div>

      <ReconciliationClient logs={data.mappedLogs} userRole={data.userRole || session.user.role} />
    </div>
  );
}
