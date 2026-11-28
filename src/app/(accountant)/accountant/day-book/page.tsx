import { loadDayBookPageData } from "@/components/accounting/loaders";
import { DayBookClient } from "@/components/accounting/DayBookClient";

export const dynamic = "force-dynamic";

export default async function AccountantDayBookPage({
  searchParams,
}: {
  searchParams?: Promise<{ startDate?: string; endDate?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const data = await loadDayBookPageData(
    "/accountant/day-book",
    sp.startDate,
    sp.endDate,
  );
  return <DayBookClient basePath="/accountant" {...data} />;
}
