import { loadDayBookPageData } from "@/components/accounting/loaders";
import { DayBookClient } from "@/components/accounting/DayBookClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingDayBookPage({
  searchParams,
}: {
  searchParams?: Promise<{ startDate?: string; endDate?: string }>;
}) {
  const sp = searchParams ? await searchParams : {};
  const data = await loadDayBookPageData(
    "/school/accounting/day-book",
    sp.startDate,
    sp.endDate,
  );
  return <DayBookClient basePath="/school/accounting" {...data} />;
}
