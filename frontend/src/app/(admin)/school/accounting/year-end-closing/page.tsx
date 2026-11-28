import { loadYearEndClosingPageData } from "@/components/accounting/loaders";
import { YearEndClosingClient } from "@/components/accounting/YearEndClosingClient";

export const dynamic = "force-dynamic";

export default async function SchoolAccountingYearEndClosingPage() {
  const data = await loadYearEndClosingPageData(
    "/school/accounting/year-end-closing",
  );
  return <YearEndClosingClient {...data} />;
}
