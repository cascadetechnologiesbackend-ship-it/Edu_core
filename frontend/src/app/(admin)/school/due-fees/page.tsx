export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { Clock } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { QuickActionBar } from "@/components/finance/QuickActionBar";
import { DueFeesClient, type DueFeesActiveFilters } from "./DueFeesClient";

export interface DueFeesSearchParams {
  ayId?: string;
  classId?: string;
  sectionId?: string;
  feeHeadId?: string;
  term?: string;
  status?: string;
  dueDateFrom?: string;
  dueDateTo?: string;
  minDue?: string;
  maxDue?: string;
  bracket?: string;
  q?: string;
  cursor?: string;
}

export default async function DueFeesPage({
  searchParams,
}: {
  searchParams?: Promise<DueFeesSearchParams> | DueFeesSearchParams;
}) {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) redirect("/login");

  const access = assertRouteAccess(session.user.role, "/school/due-fees", {
    id: session.user.id,
    email: session.user.email ?? undefined,
    schoolId: session.user.schoolId,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const resolvedParams = searchParams ? await Promise.resolve(searchParams) : {};
  const data = await serverTrpcQuery<{
    userRole: string;
    pageSize: number;
    items: any[];
    bucketSummary: {
      totalDue: number;
      bracket0to30: number;
      bracket31to60: number;
      bracket60plus: number;
      totalCount: number;
    };
    nextCursor: string | null;
    activeCursor?: string;
    academicYearsList: Array<{ id: string; label: string; isActive?: boolean }>;
    classesList: Array<{ id: string; label: string }>;
    sectionsList: Array<{ id: string; label: string; classId: string }>;
    feeHeadsList: Array<{ id: string; label: string }>;
    activeFilters: DueFeesActiveFilters;
  }>("fees.getDueFeesPage", resolvedParams);

  return (
    <div className="space-y-6">
      <FinanceTabs activeSection="finance" userRole={data.userRole || session.user.role} />

      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-card p-6 rounded-3xl border border-border/40 shadow-sm">
        <div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
            <Clock className="w-3.5 h-3.5" /> Receivables & Aging Monitor
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
            Pending & Overdue Fee Dues
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Track unpaid student fee invoices, aging brackets, and send automated due reminders.
          </p>
        </div>

        <QuickActionBar userRole={data.userRole || session.user.role} />
      </div>

      <DueFeesClient
        userRole={data.userRole || session.user.role}
        items={data.items}
        totalDue={data.bucketSummary.totalDue}
        bracket0to30={data.bucketSummary.bracket0to30}
        bracket31to60={data.bucketSummary.bracket31to60}
        bracket60plus={data.bucketSummary.bracket60plus}
        totalCount={data.bucketSummary.totalCount}
        pageSize={data.pageSize}
        nextCursor={data.nextCursor}
        activeCursor={data.activeCursor}
        academicYearsList={data.academicYearsList}
        classesList={data.classesList}
        sectionsList={data.sectionsList}
        feeHeadsList={data.feeHeadsList}
        activeFilters={data.activeFilters}
      />
    </div>
  );
}
