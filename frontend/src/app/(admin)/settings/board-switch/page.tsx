import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import BoardSwitchClient from "./BoardSwitchClient";

export const dynamic = "force-dynamic";

export default async function BoardSwitchPage() {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id) redirect("/login");

  const access = assertRouteAccess(authData.user.role, "/settings/board-switch", {
    id: authData.user.id,
    email: authData.user.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");
  if (!authData.user.schoolId) redirect("/super-admin/dashboard");

  const data = await serverTrpcQuery<{
    currentBoard: string;
    futureYears: Array<{
      id: string;
      label: string;
      startDate: string;
      endDate: string;
    }>;
    canApprove: boolean;
  }>("settings.boardSwitch.getPageData");

  return (
    <BoardSwitchClient
      currentBoard={data.currentBoard}
      futureYears={data.futureYears}
      canApprove={data.canApprove}
    />
  );
}
