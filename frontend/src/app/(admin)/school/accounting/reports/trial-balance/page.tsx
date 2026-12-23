import React from "react";
import { redirect } from "next/navigation";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import type { TrialBalanceReport } from "@/types/accounting";
import { TrialBalanceClient } from "./TrialBalanceClient";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";

interface TrialBalancePageProps {
  searchParams: {
    startDate?: string;
    endDate?: string;
  };
}

export default async function TrialBalancePage({ searchParams }: TrialBalancePageProps) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");
  if (!["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(authRes.user.role)) {
    redirect("/login");
  }

  const { report, schoolName, userRole } = await serverTrpcQuery<{
    userRole: string;
    schoolName: string;
    report: TrialBalanceReport;
  }>("accounting.getTrialBalance", {
    ...(searchParams.startDate ? { startDate: searchParams.startDate } : {}),
    ...(searchParams.endDate ? { endDate: searchParams.endDate } : {}),
  });

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Link
              href="/school/accounting/reports"
              className="text-xs text-[#00875A] dark:text-[#63E6BE] hover:underline inline-flex items-center gap-1"
            >
              <ArrowLeft className="w-3 h-3" />
              Financial Reports Hub
            </Link>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Trial Balance Statement
          </h1>
          <p className="text-sm text-muted-foreground">
            Verifies arithmetic balance of all debit and credit ledger balances for {schoolName}
          </p>
        </div>
      </div>

      <FinanceTabs activeSection="accounts" />

      <TrialBalanceClient initialReport={report} userRole={userRole} />
    </div>
  );
}
