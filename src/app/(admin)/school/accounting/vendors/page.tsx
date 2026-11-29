import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadVendorsPageData } from "@/components/accounting/loaders";
import { VendorsClient } from "@/components/accounting/VendorsClient";

export const dynamic = "force-dynamic";

export default async function SchoolVendorsPage() {
  const data = await loadVendorsPageData("/school/accounting/vendors");
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <VendorsClient
        basePath="/school/accounting"
        vendors={data.vendors}
        canMutate={data.canMutate}
      />
    </div>
  );
}
