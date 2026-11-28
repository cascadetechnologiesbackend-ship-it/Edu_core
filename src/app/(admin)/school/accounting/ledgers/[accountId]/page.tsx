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
  return <LedgerStatementClient {...data} />;
}
