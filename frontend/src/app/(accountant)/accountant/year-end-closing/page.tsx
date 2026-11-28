import { loadYearEndClosingPageData } from "@/components/accounting/loaders";
import { YearEndClosingClient } from "@/components/accounting/YearEndClosingClient";

export const dynamic = "force-dynamic";

export default async function AccountantYearEndClosingPage() {
  const data = await loadYearEndClosingPageData("/accountant/year-end-closing");
  return <YearEndClosingClient {...data} />;
}
