import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentRightsRedirectPage() {
  const session = await auth();
  assertRouteAccess("/parent/rights", (session?.user as any)?.role);
  redirect("/portal/rights");
}
