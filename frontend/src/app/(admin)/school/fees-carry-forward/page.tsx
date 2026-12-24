export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import { CarryForwardClient } from "./CarryForwardClient";

export default async function FeesCarryForwardPage({
  searchParams,
}: {
  searchParams?: Promise<{ fromYearId?: string }> | { fromYearId?: string };
}) {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");

  const access = assertRouteAccess(session.user.role, "/school/fees-carry-forward", {
    id: session.user.id,
    email: session.user.email ?? undefined,
    schoolId: session.user.schoolId,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const resolvedParams = searchParams ? await Promise.resolve(searchParams) : {};
  const fromYearId = resolvedParams.fromYearId || undefined;

  const data = await serverTrpcQuery<{
    userRole: string;
    academicYears: Array<{ id: string; name: string; isActive: boolean }>;
    initialFromYearId: string | null;
    studentsWithDues: any[];
    previousMigrations: any[];
  }>("fees.getFeesCarryForwardPage", fromYearId ? { fromYearId } : undefined);

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={data.userRole || session.user.role} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20">
            <RefreshCw className="w-3.5 h-3.5" /> Year-End Balance Migration
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Fees Carry Forward & Arrears Rollover
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Migrate unpaid prior-year balances cleanly into the active academic session as itemized arrears invoices.
          </p>
        </div>

        <QuickActionBar userRole={data.userRole || session.user.role} />
      </div>

      <CarryForwardClient
        academicYears={data.academicYears}
        {...(data.initialFromYearId ? { initialFromYearId: data.initialFromYearId } : {})}
        studentsWithDues={data.studentsWithDues}
        previousMigrations={data.previousMigrations}
      />
    </div>
  );
}
