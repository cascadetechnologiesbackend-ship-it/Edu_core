import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadPettyCashPageData } from "@/components/accounting/loaders";
import { PettyCashClient } from "@/components/accounting/PettyCashClient";

export const dynamic = "force-dynamic";

export default async function SchoolPettyCashPage() {
  const data = await loadPettyCashPageData("/school/accounting/petty-cash");
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <PettyCashClient
        basePath="/school/accounting"
        imprest={data.imprest}
        bankAccounts={data.bankAccounts}
        expenseAccounts={data.expenseAccounts}
        costCentres={data.costCentres}
        recentEntries={data.recentEntries}
        canMutate={data.canMutate}
        canConfigureFloat={data.canConfigureFloat}
      />
    </div>
  );
}
