import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import BoardProfileClient from "./BoardProfileClient";

export const dynamic = "force-dynamic";

export default async function BoardProfilePage() {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id) redirect("/login");

  const access = assertRouteAccess(authData.user.role, "/settings/board-profile", {
    id: authData.user.id,
    email: authData.user.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");
  if (!authData.user.schoolId) redirect("/super-admin/dashboard");

  const data = await serverTrpcQuery<{
    initialProfile: any;
    blueprintVersion: string;
  }>("settings.boardProfile.getPageData");

  return (
    <BoardProfileClient
      initialProfile={data.initialProfile}
      blueprintVersion={data.blueprintVersion}
    />
  );
}
