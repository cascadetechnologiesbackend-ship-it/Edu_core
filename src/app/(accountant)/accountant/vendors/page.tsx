import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadVendorsPageData } from "@/components/accounting/loaders";
import { VendorsClient } from "@/components/accounting/VendorsClient";

export const dynamic = "force-dynamic";

export default async function AccountantVendorsPage() {
  const data = await loadVendorsPageData("/accountant/vendors");
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <VendorsClient
        basePath="/accountant"
        vendors={data.vendors}
        canMutate={data.canMutate}
      />
    </div>
  );
}
