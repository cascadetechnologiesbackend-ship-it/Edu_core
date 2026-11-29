import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadReceiptsPaymentsPageData } from "@/components/accounting/loaders";
import { ReceiptsPaymentsClient } from "@/components/accounting/ReceiptsPaymentsClient";

export const dynamic = "force-dynamic";

export default async function SchoolReceiptsPaymentsPage({
  searchParams,
}: {
  searchParams?: Promise<{ startDate?: string; endDate?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const data = await loadReceiptsPaymentsPageData(
    "/school/accounting/reports/receipts-payments",
    sp.startDate,
    sp.endDate,
  );
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <ReceiptsPaymentsClient
        basePath="/school/accounting"
        schoolName={data.schoolName}
        report={data.report}
      />
    </div>
  );
}
