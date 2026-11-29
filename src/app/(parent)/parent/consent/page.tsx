import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentConsentRedirectPage() {
  const session = await auth();
  assertRouteAccess("/parent/consent", (session?.user as any)?.role);
  redirect("/portal/consent");
}
