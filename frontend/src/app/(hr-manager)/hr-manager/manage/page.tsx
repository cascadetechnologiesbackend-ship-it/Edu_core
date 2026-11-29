import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function HrManagerManagePage() {
  await assertRouteAccess("/hr-manager/manage");
  redirect("/hr");
}
