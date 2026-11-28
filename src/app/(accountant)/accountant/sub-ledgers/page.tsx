import { loadSubLedgersPageData } from "@/components/accounting/loaders";
import { SubLedgersClient } from "@/components/accounting/SubLedgersClient";

export const dynamic = "force-dynamic";

export default async function AccountantSubLedgersPage() {
  const data = await loadSubLedgersPageData("/accountant/sub-ledgers");
  return <SubLedgersClient {...data} />;
}
