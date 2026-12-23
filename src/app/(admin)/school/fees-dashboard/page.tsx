export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { IndianRupee } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import { FeesDashboardClient } from "./FeesDashboardClient";

export default async function FeesDashboardPage({
  searchParams,
}: {
  searchParams?: Promise<{ ayId?: string }> | { ayId?: string };
}) {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");

  const access = assertRouteAccess(session.user.role, "/school/fees-dashboard", {
    id: session.user.id,
    email: session.user.email ?? undefined,
    schoolId: session.user.schoolId,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const resolvedParams = searchParams ? await Promise.resolve(searchParams) : {};
  const data = await serverTrpcQuery<{
    userRole: string;
    activeSchool: { id: string; name: string };
    allAcademicYears: Array<{
      id: string;
      label: string;
      isActive: boolean;
      isLocked: boolean;
      startDate?: string;
      endDate?: string;
      lockReason?: string | null;
    }>;
    selectedAyId: string;
    todayCollected: number;
    todayPaymentsCount: number;
    kpisBands23: {
      totalBilled: number;
      totalCollected: number;
      totalDues: number;
      recoveryRate: number;
      overdue60Plus: number;
    };
    aging: {
      current: number;
      days0to30: number;
      days31to60: number;
      days60plus: number;
    };
    topDefaulters: any[];
    recentPayments: any[];
    modeBreakdown: any[];
    classStats: any[];
  } | null>("fees.getFeesDashboardPage", resolvedParams.ayId ? { ayId: resolvedParams.ayId } : undefined);

  if (!data) redirect("/dashboard");

  const role = data.userRole || session.user.role;

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={role} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#248A3D]/10 dark:bg-[#30D158]/10 text-[#248A3D] dark:text-[#30D158] border border-[#248A3D]/20 dark:border-[#30D158]/20">
            <IndianRupee className="w-3.5 h-3.5" /> Finance Command Hub
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Fee Collection & Treasury Dashboard
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Real-time fee recovery, overdue aging, class-wise collection rates, and fiscal year controls for{" "}
            <span className="font-semibold text-foreground">{data.activeSchool.name}</span>.
          </p>
        </div>

        <QuickActionBar userRole={role} />
      </div>

      <FeesDashboardClient
        academicYearsList={data.allAcademicYears}
        selectedAyId={data.selectedAyId}
        userRole={role}
        kpis={{
          todayCollected: data.todayCollected,
          todayPaymentsCount: data.todayPaymentsCount,
          ...data.kpisBands23,
        }}
        aging={data.aging}
        topDefaulters={data.topDefaulters}
        recentPayments={data.recentPayments}
        modeBreakdown={data.modeBreakdown}
        classStats={data.classStats}
      />
    </div>
  );
}
