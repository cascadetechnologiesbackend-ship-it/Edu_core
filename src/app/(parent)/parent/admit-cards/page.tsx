import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function ParentAdmitCardsRedirectPage() {
  await assertRouteAccess("/parent/admit-cards");
  redirect("/portal/admit-cards");
}
