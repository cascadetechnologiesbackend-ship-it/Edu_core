import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadLedgerPageData } from "@/components/accounting/loaders";
import { LedgerStatementClient } from "@/components/accounting/LedgerStatementClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingLedgerPage({
  params,
  searchParams,
}: {
  params: Promise<{ accountId: string }>;
  searchParams?: Promise<{ startDate?: string; endDate?: string }>;
}) {
  const { accountId } = await params;
  const sp = searchParams ? await searchParams : {};
  const data = await loadLedgerPageData(
    `/school/accounting/ledgers/${accountId}`,
    accountId,
    sp.startDate,
    sp.endDate,
  );
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <LedgerStatementClient basePath="/school/accounting" {...data} />
    </div>
  );
}
