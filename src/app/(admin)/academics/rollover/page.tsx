import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import RolloverClient from "./RolloverClient";

export const dynamic = "force-dynamic";

export default async function RolloverPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/academics/rollover", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await serverTrpcQuery<{
    userRole: string;
    activeYearId: string | null;
    runs: any[];
    initialReadyCheck: any;
  }>("academics.rollover.getPageData");

  return (
    <RolloverClient
      userRole={data.userRole}
      activeYearId={data.activeYearId}
      runs={data.runs}
      initialReadyCheck={data.initialReadyCheck}
    />
  );
}
