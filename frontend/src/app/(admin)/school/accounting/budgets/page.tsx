import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadBudgetsPageData } from "@/components/accounting/loaders";
import { BudgetsClient } from "@/components/accounting/BudgetsClient";

export const dynamic = "force-dynamic";

export default async function SchoolBudgetsPage({
  searchParams,
}: {
  searchParams?: Promise<{ ayId?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const data = await loadBudgetsPageData("/school/accounting/budgets", sp.ayId);
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <BudgetsClient
        basePath="/school/accounting"
        academicYears={data.academicYears}
        selectedAcademicYearId={data.selectedAcademicYearId}
        accounts={data.accounts}
        variance={data.variance}
        canMutate={data.canMutate}
      />
    </div>
  );
}
