import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuard";

export default async function TransportManagerManagePage() {
  await assertRouteAccess("/transport-manager/manage");
  redirect("/transport");
}
