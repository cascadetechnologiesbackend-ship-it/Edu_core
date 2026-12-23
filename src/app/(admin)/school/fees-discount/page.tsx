export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { Percent } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { ConcessionsClient } from "./ConcessionsClient";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";

export default async function FeesDiscountPage() {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");

  const data = await serverTrpcQuery<{
    userRole: string;
    mappedDiscounts: any[];
    mappedConcessions: any[];
    headsList: Array<{ id: string; name: string }>;
  }>("fees.getFeesDiscountPage");

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={data.userRole || session.user.role} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20">
            <Percent className="w-3.5 h-3.5" /> Setup & Concessions
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Fees Concessions & Discount Policies
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Configure institutional discount policies, sibling concessions, staff-ward waivers, and student allocations.
          </p>
        </div>

        <QuickActionBar userRole={data.userRole || session.user.role} />
      </div>

      <ConcessionsClient
        discounts={data.mappedDiscounts}
        concessions={data.mappedConcessions}
        heads={data.headsList}
      />
    </div>
  );
}
