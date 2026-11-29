import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuard";

export default async function ParentAdmitCardsRedirectPage() {
  await assertRouteAccess("/parent/admit-cards");
  redirect("/portal/admit-cards");
}
