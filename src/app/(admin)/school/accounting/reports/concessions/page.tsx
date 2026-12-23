export const dynamic = "force-dynamic";

import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Percent } from "lucide-react";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { ConcessionSummaryClient } from "./ConcessionSummaryClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import type { ConcessionSummaryReport } from "@/types/accounting";

interface ConcessionSummaryPageProps {
  searchParams?: {
    academicYearId?: string;
  };
}

export default async function ConcessionSummaryReportPage({
  searchParams,
}: ConcessionSummaryPageProps) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");
  if (
    !["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT", "PRINCIPAL"].includes(
      authRes.user.role,
    )
  ) {
    redirect("/login");
  }

  const data = await withDataPhaseTiming(
    "/school/accounting/reports/concessions",
    async () => {
      return await serverTrpcQuery<{
        userRole: string;
        schoolName: string;
        yearOptions: Array<{
          id: string;
          label: string;
          isActive: boolean;
          isLocked: boolean;
        }>;
        report: ConcessionSummaryReport;
      }>("accounting.getConcessionSummaryPage", {
        academicYearId: searchParams?.academicYearId || null,
      });
    },
  );

  const isAdmin = data.userRole === "SUPER_ADMIN" || data.userRole === "SCHOOL_ADMIN";

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Link
              href="/school/accounting/reports"
              className="text-xs text-[#00875A] dark:text-[#63E6BE] hover:underline inline-flex items-center gap-1 font-medium"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Financial Reports Hub
            </Link>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Concession & Waiver Summary Report
          </h1>
          <p className="text-sm text-muted-foreground">
            Revenue foregone analysis aggregated by Policy × Term × Class for {data.schoolName}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
            <Percent className="w-3.5 h-3.5" />
            ACC-07 Revenue Realization
          </span>
          {!isAdmin && (
            <span className="text-xs px-2.5 py-1 rounded-md bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300 font-medium">
              Read-Only View
            </span>
          )}
        </div>
      </div>

      <FinanceTabs activeSection="accounts" />

      <ConcessionSummaryClient
        initialReport={data.report}
        academicYears={data.yearOptions}
        userRole={data.userRole}
      />
    </div>
  );
}
