import { FinanceTabs } from "@/components/finance/FinanceTabs";
import { loadBrsPageData } from "@/components/accounting/loaders";
import { BrsClient } from "@/components/accounting/BrsClient";

export const dynamic = "force-dynamic";

export default async function AccountantBrsPage({
  searchParams,
}: {
  searchParams?: Promise<{ bankAccountId?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const data = await loadBrsPageData(
    "/accountant/bank-reconciliation",
    sp.bankAccountId,
  );
  return (
    <div className="container mx-auto p-4 md:p-6 space-y-6 max-w-7xl">
      <FinanceTabs activeSection="accounts" userRole={data.userRole} />
      <BrsClient basePath="/accountant" {...data} />
    </div>
  );
}
