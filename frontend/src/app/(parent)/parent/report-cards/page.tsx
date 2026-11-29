import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentReportCardsRedirectPage() {
  const session = await auth();
  assertRouteAccess("/parent/report-cards", (session?.user as any)?.role);
  redirect("/portal/report-cards");
}
