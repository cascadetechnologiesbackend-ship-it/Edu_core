import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadReportsPageData } from "@/components/accounting/loaders";
import { AccountingReportsClient } from "@/components/accounting/AccountingReportsClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingReportsPage({
  searchParams,
}: {
  searchParams?: Promise<{ startDate?: string; endDate?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const data = await loadReportsPageData(
    "/school/accounting/reports",
    sp.startDate,
    sp.endDate,
  );
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <AccountingReportsClient basePath="/school/accounting" {...data} />
    </div>
  );
}
