export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { FileText } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { ChallansClient } from "./ChallansClient";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";

export default async function FeeChallansPage() {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");

  const data = await serverTrpcQuery<{
    userRole: string;
    schoolName?: string;
    mappedChallans: any[];
    mappedUnpaidInvoices: any[];
  }>("fees.getFeeChallansPage");

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={data.userRole || session.user.role} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
            <FileText className="w-3.5 h-3.5" /> Operations & Banking
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Bank Fee Challans
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Offline 3-part bank deposit challan generator (Student Copy, School Copy, Bank Copy) and settlement clearance.
          </p>
        </div>

        <QuickActionBar userRole={data.userRole || session.user.role} />
      </div>

      <ChallansClient
        challans={data.mappedChallans}
        schoolName={data.schoolName || "School"}
        unpaidInvoices={data.mappedUnpaidInvoices}
      />
    </div>
  );
}
