import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { TimetablesHubClient } from "./TimetablesHubClient";

export const dynamic = "force-dynamic";

export default async function TimetablesPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/timetables", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/dashboard");
  }

  const data = await serverTrpcQuery<any>("timetable.getHubPageData");

  return (
    <TimetablesHubClient
      initialData={data}
      userRole={auth.user.role || "SCHOOL_ADMIN"}
    />
  );
}
