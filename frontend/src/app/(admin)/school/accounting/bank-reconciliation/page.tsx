import { loadBrsPageData } from "@/components/accounting/loaders";
import { BrsClient } from "@/components/accounting/BrsClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingBrsPage({
  searchParams,
}: {
  searchParams?: Promise<{ bankAccountId?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const data = await loadBrsPageData(
    "/school/accounting/bank-reconciliation",
    sp.bankAccountId,
  );
  return <BrsClient basePath="/school/accounting" {...data} />;
}
