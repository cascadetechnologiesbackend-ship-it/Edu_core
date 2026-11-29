import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuard";

export default async function ParentConsentRedirectPage() {
  await assertRouteAccess("/parent/consent");
  redirect("/portal/consent");
}
