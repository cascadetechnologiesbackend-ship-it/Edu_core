import { loadSubLedgersPageData } from "@/components/accounting/loaders";
import { SubLedgersClient } from "@/components/accounting/SubLedgersClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingSubLedgersPage() {
  const data = await loadSubLedgersPageData("/school/accounting/sub-ledgers");
  return <SubLedgersClient {...data} />;
}
