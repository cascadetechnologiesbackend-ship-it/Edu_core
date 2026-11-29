import React from "react";
import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { BrsClient } from "@/components/accounting/BrsClient";
import { loadBrsPageData } from "@/components/accounting/loaders";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { assertQueryBudget } from "@schoolmitra/database";
import { requireAuth } from "@/lib/serverAuth";

export const metadata = {
  title: "Bank Statement Reconciliation (BRS) | SchoolMitra",
  description:
    "Match bank statement lines against GL bank ledger using canonical WP10b double-entry matching.",
};

interface PageProps {
  searchParams: {
    bankAccountId?: string;
  };
}

export default async function BankReconciliationPage({ searchParams }: PageProps) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "ACCOUNTANT"] as const);
  const data = await withDataPhaseTiming("/school/accounts/bank-reconciliation", async () =>
    assertQueryBudget(
      () => loadBrsPageData("/school/accounts/bank-reconciliation", searchParams.bankAccountId),
      { maxQueries: 10, label: "/school/accounts/bank-reconciliation" },
    ),
  );

  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={ctx.role} />
      <BrsClient basePath="/school/accounts/bank-reconciliation" {...data} />
    </div>
  );
}
