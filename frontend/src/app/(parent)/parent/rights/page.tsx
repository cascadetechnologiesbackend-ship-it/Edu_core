import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuard";

export default async function ParentRightsRedirectPage() {
  await assertRouteAccess("/parent/rights");
  redirect("/portal/rights");
}
