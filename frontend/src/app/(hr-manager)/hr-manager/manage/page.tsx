import { redirect } from "next/navigation";
import { getCachedSession as auth } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function HrManagerManagePage() {
  const session = await auth();
  assertRouteAccess("/hr-manager/manage", (session?.user as any)?.role);
  redirect("/hr");
}
