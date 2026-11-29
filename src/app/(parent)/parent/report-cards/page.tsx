import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentReportCardsRedirectPage() {
  await assertRouteAccess("/parent/report-cards");
  redirect("/portal/report-cards");
}
