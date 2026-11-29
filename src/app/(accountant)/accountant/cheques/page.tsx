import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadChequesPageData } from "@/components/accounting/loaders";
import { ChequesPdcClient } from "@/components/accounting/ChequesPdcClient";

export const dynamic = "force-dynamic";

export default async function AccountantChequesPage() {
  const data = await loadChequesPageData("/accountant/cheques");
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <ChequesPdcClient
        basePath="/accountant"
        cheques={data.cheques}
        bankAccounts={data.bankAccounts}
        summary={data.summary}
        canMutate={data.canMutate}
      />
    </div>
  );
}
