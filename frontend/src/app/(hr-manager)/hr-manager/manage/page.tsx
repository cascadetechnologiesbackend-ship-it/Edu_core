import { redirect } from "next/navigation";
import { getBackendServerAuth } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";

export const dynamic = "force-dynamic";

export default async function HrManagerManagePage() {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id) {
    redirect("/login");
  }
  const access = assertRouteAccess(authData.user.role, "/hr-manager/manage", {
    id: authData.user.id,
    email: authData.user.email ?? undefined,
    schoolId: authData.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }
  redirect("/hr");
}
