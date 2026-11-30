import { redirect } from "next/navigation";
import { getCachedSession as auth } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentAdmitCardsRedirectPage() {
  const session = await auth();
  assertRouteAccess("/parent/admit-cards", (session?.user as any)?.role);
  redirect("/portal/admit-cards");
}
