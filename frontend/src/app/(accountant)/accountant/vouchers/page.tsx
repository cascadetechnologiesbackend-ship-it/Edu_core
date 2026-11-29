import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadVouchersPageData } from "@/components/accounting/loaders";
import { VouchersClient } from "@/components/accounting/VouchersClient";

export const dynamic = "force-dynamic";

export default async function AccountantVouchersPage({
  searchParams,
}: {
  searchParams?: Promise<{
    new?: string;
    partyType?: string;
    partyId?: string;
    amount?: string;
    narration?: string;
  }>;
}) {
  const [data, sp] = await Promise.all([
    loadVouchersPageData("/accountant/vouchers"),
    searchParams ? searchParams : Promise.resolve({}),
  ]);
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <VouchersClient
        basePath="/accountant"
        schoolName={data.schoolName}
        initialVouchers={data.vouchers}
        accounts={data.accounts}
        vendors={data.vendors}
        costCentres={data.costCentres}
        bankAccounts={data.bankAccounts}
        canCancel={data.canCancel}
        canApprove={data.canApprove}
        initialPreset={sp}
      />
    </div>
  );
}
