import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import BoardResultImportClient from "./BoardResultImportClient";

export const dynamic = "force-dynamic";

export default async function BoardResultImportPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams/results-import", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await serverTrpcQuery<{
    defaultBoard: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
    academicYears: any[];
    classes: any[];
    imports: any[];
    canCommit: boolean;
  }>("exams.getBoardResultImportPageData");

  return <BoardResultImportClient {...data} />;
}
