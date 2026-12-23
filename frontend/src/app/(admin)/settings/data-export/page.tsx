export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import DataExportClient from "./DataExportClient";

export default async function SettingsDataExportPage() {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id) redirect("/login");

  const access = assertRouteAccess(authData.user.role, "/settings/data-export", {
    id: authData.user.id,
    email: authData.user.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/dashboard");
  if (!authData.user.schoolId) redirect("/super-admin/dashboard");

  const data = await serverTrpcQuery<{
    userRole: string;
    academicYears: Array<{ id: string; label: string; isActive: boolean }>;
    initialJobs: any[];
  }>("settings.dataExport.getPageData");

  return (
    <DataExportClient
      userRole={data.userRole}
      academicYears={data.academicYears}
      initialJobs={data.initialJobs}
    />
  );
}
