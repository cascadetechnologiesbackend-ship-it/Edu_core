import { redirect } from "next/navigation";
import { getCachedSession as auth } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function HrManagerManagePage() {
  const session = await auth();
  const access = assertRouteAccess((session?.user as any)?.role, "/hr-manager/manage", {
    id: session?.user?.id,
    email: session?.user?.email ?? undefined,
    schoolId: (session?.user as any)?.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }
  redirect("/hr");
}
