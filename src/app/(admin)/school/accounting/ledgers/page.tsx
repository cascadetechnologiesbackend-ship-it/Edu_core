import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadCoaDirectoryPageData } from "@/components/accounting/loaders";
import { ChartOfAccountsClient } from "@/components/accounting/ChartOfAccountsClient";

export const dynamic = "force-dynamic";

export default async function SchoolLedgersDirectoryPage() {
  const data = await loadCoaDirectoryPageData("/school/accounting/ledgers");
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <ChartOfAccountsClient
        basePath="/school/accounting"
        accounts={data.accounts}
        accountingSettings={data.accountingSettings}
        vendors={data.vendors}
        costCentres={data.costCentres}
        canEdit={data.canEdit}
        canCreate={data.canCreate}
      />
    </div>
  );
}
