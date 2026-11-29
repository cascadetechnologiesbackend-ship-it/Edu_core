import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadSubLedgersPageData } from "@/components/accounting/loaders";
import { SubLedgersClient } from "@/components/accounting/SubLedgersClient";

export const dynamic = "force-dynamic";

export default async function AccountantSubLedgersPage() {
  const data = await loadSubLedgersPageData("/accountant/sub-ledgers");
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <SubLedgersClient
        basePath="/accountant"
        asOfDate={data.asOfDate}
        debtors={data.debtors}
        rteReceivables={data.rteReceivables}
        creditors={data.creditors}
      />
    </div>
  );
}
