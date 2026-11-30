import { redirect } from "next/navigation";
import { getCachedSession as auth } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentRightsRedirectPage() {
  const session = await auth();
  assertRouteAccess("/parent/rights", (session?.user as any)?.role);
  redirect("/portal/rights");
}
