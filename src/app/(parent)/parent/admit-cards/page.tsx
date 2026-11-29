import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentAdmitCardsRedirectPage() {
  const session = await auth();
  assertRouteAccess("/parent/admit-cards", (session?.user as any)?.role);
  redirect("/portal/admit-cards");
}
