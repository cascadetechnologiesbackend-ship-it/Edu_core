import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuard";

export default async function HrManagerManagePage() {
  await assertRouteAccess("/hr-manager/manage");
  redirect("/hr");
}
