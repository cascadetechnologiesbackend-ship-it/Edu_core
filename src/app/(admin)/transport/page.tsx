import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import TransportClientTabs from "./TransportClientTabs";

export const metadata: Metadata = {
  title: "Transport Management | SchoolMitra",
};

export const dynamic = "force-dynamic";

export default async function TransportPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/transport", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const data = await withDataPhaseTiming("/transport", async () => {
    return await serverTrpcQuery<{
      vehicles: any[];
      driversList: any[];
      routesList: any[];
      passes: any[];
      students: any[];
      role: string;
      userId: string;
      isAdmin: boolean;
    }>("transport.getPageData");
  });

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
          Transport Management
        </h1>
        <p className="text-gray-500 mt-1">
          Monitor vehicles, assign bus passes under DPDP consent, and track
          route progress.
        </p>
      </div>

      <TransportClientTabs
        vehicles={data.vehicles}
        driversList={data.driversList}
        routesList={data.routesList}
        passes={data.passes}
        students={data.students}
        role={data.role}
        userId={data.userId}
        isAdmin={data.isAdmin}
      />
    </div>
  );
}
