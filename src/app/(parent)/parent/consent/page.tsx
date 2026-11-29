import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentConsentRedirectPage() {
  await assertRouteAccess("/parent/consent");
  redirect("/portal/consent");
}
