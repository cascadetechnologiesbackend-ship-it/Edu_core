import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import ReportCardTemplatesClient from "./ReportCardTemplatesClient";

export const dynamic = "force-dynamic";

export default async function ReportCardTemplatesPage() {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id) redirect("/login");

  const access = assertRouteAccess(
    authData.user.role,
    "/settings/report-cards",
    {
      id: authData.user.id,
      email: authData.user.email,
    },
  );
  if (!access.allowed) redirect(access.redirectUrl || "/login");
  if (!authData.user.schoolId) redirect("/super-admin/dashboard");

  const data = await serverTrpcQuery<{
    defaultBoard: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
    templates: Array<{
      id: string;
      board: string;
      classCategory: string;
      templateKey: string;
      isDefault: boolean;
    }>;
  }>("settings.reportCards.getPageData");

  return <ReportCardTemplatesClient {...data} />;
}
