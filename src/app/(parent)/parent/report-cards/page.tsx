import { redirect } from "next/navigation";
import { getBackendServerSession } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentReportCardsRedirectPage() {
  const session = await getBackendServerSession();
  const access = assertRouteAccess(
    (session?.user as any)?.role,
    "/parent/report-cards",
    {
      id: session?.user?.id,
      email: session?.user?.email ?? undefined,
      schoolId: (session?.user as any)?.schoolId ?? undefined,
    },
  );
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }
  redirect("/portal/report-cards");
}
