import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import StudentExitClient from "./StudentExitClient";

export const dynamic = "force-dynamic";

export default async function StudentExitPage({
  params,
}: {
  params: { id: string };
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, `/students/${params.id}/exit`, {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const workspace = await serverTrpcQuery<any>("studentExit.getWorkspace", {
    studentId: params.id,
  });

  return (
    <StudentExitClient
      workspace={workspace}
      userRole={auth.user.role}
      currentUserId={auth.user.id}
    />
  );
}
