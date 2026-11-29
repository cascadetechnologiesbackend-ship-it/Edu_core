import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function TransportManagerManagePage() {
  const session = await auth();
  assertRouteAccess("/transport-manager/manage", (session?.user as any)?.role);
  redirect("/transport");
}
