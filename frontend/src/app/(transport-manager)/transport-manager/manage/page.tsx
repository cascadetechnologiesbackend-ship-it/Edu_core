import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function TransportManagerManagePage() {
  await assertRouteAccess("/transport-manager/manage");
  redirect("/transport");
}
