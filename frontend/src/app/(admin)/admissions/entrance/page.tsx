import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import EntranceClient from "./EntranceClient";

export const dynamic = "force-dynamic";

export default async function EntrancePage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) redirect("/login");

  const access = assertRouteAccess(auth.user.role, "/admissions/entrance", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await serverTrpcQuery<any>("admissions.entrance.getData");

  return <EntranceClient initialData={data} userRole={auth.user.role} />;
}
