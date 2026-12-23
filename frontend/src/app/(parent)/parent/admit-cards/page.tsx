import { redirect } from "next/navigation";
import { getBackendServerSession } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentAdmitCardsRedirectPage() {
  const session = await getBackendServerSession();
  const access = assertRouteAccess(
    (session?.user as any)?.role,
    "/parent/admit-cards",
    {
      id: session?.user?.id,
      email: session?.user?.email ?? undefined,
      schoolId: (session?.user as any)?.schoolId ?? undefined,
    },
  );
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }
  redirect("/portal/admit-cards");
}
