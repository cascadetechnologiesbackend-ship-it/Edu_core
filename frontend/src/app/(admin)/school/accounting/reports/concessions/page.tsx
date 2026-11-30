export const dynamic = "force-dynamic";

import React from "react";
import Link from "next/link";
import { ArrowLeft, Percent } from "lucide-react";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { withTenant } from "@/db";
import { academicYears } from "@/db/schema";
import { eq, desc } from "drizzle-orm";
import { generateConcessionSummaryReport } from "@schoolmitra/backend/lib/financialReportsEngine";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { ConcessionSummaryClient } from "./ConcessionSummaryClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { assertQueryBudget } from "@schoolmitra/database";
import { getCachedFinanceData, setCachedFinanceData } from "@/lib/financeCache";

interface ConcessionSummaryPageProps {
  searchParams?: {
    academicYearId?: string;
  };
}

export default async function ConcessionSummaryReportPage({
  searchParams,
}: ConcessionSummaryPageProps) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "ACCOUNTANT",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const data = await withDataPhaseTiming("/school/accounting/reports/concessions", async () => {
    return assertQueryBudget(
      async () => {
        const ayParam = searchParams?.academicYearId || "all";
        const filterKey = { academicYearId: ayParam };

        // 1. Fetch academic years list (S3 reference/master)
        const allYears = await withTenant(school.id, (tx) =>
          tx.query.academicYears.findMany({
            where: eq(academicYears.schoolId, school.id),
            orderBy: [desc(academicYears.startDate)],
          }),
        );

        // 2. Check S2 cache for concession summary matrix (PF-R41 / PF-R45)
        let report = await getCachedFinanceData<any>(school.id, "concessions_summary", filterKey);

        if (!report) {
          report = await generateConcessionSummaryReport(
            school.id,
            searchParams?.academicYearId || null
          );

          await setCachedFinanceData(school.id, "concessions_summary", report, {
            tags: [`school:${school.id}`, `fin:concessions:${school.id}`],
            params: filterKey,
          });
        }

        return { allYears, report };
      },
      { maxQueries: 10, label: "/school/accounting/reports/concessions" }
    );
  });

  const yearOptions = data.allYears.map((y) => ({
    id: y.id,
    label: y.label,
    isActive: y.isActive,
    isLocked: y.isLocked,
  }));

  const isAdmin = ctx.role === "SUPER_ADMIN" || ctx.role === "SCHOOL_ADMIN";

  return (
    <div className="space-y-6 p-6">
      {/* Header Banner */}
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
            Revenue foregone analysis aggregated by Policy × Term × Class for {school.name}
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

      {/* Navigation Tabs */}
      <FinanceTabs activeSection="accounts" />

      {/* Interactive Report View */}
      <ConcessionSummaryClient
        initialReport={data.report}
        academicYears={yearOptions}
        userRole={ctx.role}
      />
    </div>
  );
}
