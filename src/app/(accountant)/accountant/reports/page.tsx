import { loadReportsPageData } from "@/components/accounting/loaders";
import { AccountingReportsClient } from "@/components/accounting/AccountingReportsClient";

export const dynamic = "force-dynamic";

export default async function AccountantReportsPage({
  searchParams,
}: {
  searchParams?: Promise<{ startDate?: string; endDate?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const data = await loadReportsPageData(
    "/accountant/reports",
    sp.startDate,
    sp.endDate,
  );
  return <AccountingReportsClient basePath="/accountant" {...data} />;
}
