import { redirect } from "next/navigation";
import { getCachedSession as auth } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentConsentRedirectPage() {
  const session = await auth();
  assertRouteAccess("/parent/consent", (session?.user as any)?.role);
  redirect("/portal/consent");
}
