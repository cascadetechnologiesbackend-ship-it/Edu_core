import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadYearEndClosingPageData } from "@/components/accounting/loaders";
import { YearEndClosingClient } from "@/components/accounting/YearEndClosingClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingYearEndClosingPage() {
  const data = await loadYearEndClosingPageData(
    "/school/accounting/year-end-closing",
  );
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" />
      <YearEndClosingClient {...data} />
    </div>
  );
}
