import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadChequesPageData } from "@/components/accounting/loaders";
import { ChequesPdcClient } from "@/components/accounting/ChequesPdcClient";

export const dynamic = "force-dynamic";

export default async function SchoolChequesPage() {
  const data = await loadChequesPageData("/school/accounting/cheques");
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <ChequesPdcClient
        basePath="/school/accounting"
        cheques={data.cheques}
        bankAccounts={data.bankAccounts}
        summary={data.summary}
        canMutate={data.canMutate}
      />
    </div>
  );
}
