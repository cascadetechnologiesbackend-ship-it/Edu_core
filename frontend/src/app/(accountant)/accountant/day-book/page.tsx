import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadDayBookPageData } from "@/components/accounting/loaders";
import { DayBookClient } from "@/components/accounting/DayBookClient";

export const dynamic = "force-dynamic";

export default async function AccountantDayBookPage({
  searchParams,
}: {
  searchParams?: Promise<{ startDate?: string; endDate?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const data = await loadDayBookPageData(
    "/accountant/day-book",
    sp.startDate,
    sp.endDate,
  );
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole="ACCOUNTANT" />
      <DayBookClient basePath="/accountant" {...data} />
    </div>
  );
}
