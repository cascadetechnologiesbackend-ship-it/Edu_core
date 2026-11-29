import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadCostCentresPageData } from "@/components/accounting/loaders";
import { CostCentresClient } from "@/components/accounting/CostCentresClient";

export const dynamic = "force-dynamic";

export default async function SchoolCostCentresPage() {
  const data = await loadCostCentresPageData("/school/accounting/cost-centres");
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <CostCentresClient
        basePath="/school/accounting"
        costCentres={data.costCentres}
        canMutate={data.canMutate}
        canToggle={data.userRole === "SUPER_ADMIN" || data.userRole === "SCHOOL_ADMIN"}
      />
    </div>
  );
}
