import { redirect } from "next/navigation";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getStudentExitWorkspace } from "@schoolmitra/backend/lib/studentExitService";
import StudentExitClient from "./StudentExitClient";

export const dynamic = "force-dynamic";

export default async function StudentExitPage({
  params,
}: {
  params: { id: string };
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
  const access = assertRouteAccess(ctx.role, `/students/${params.id}/exit`, {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);
  const workspace = await getStudentExitWorkspace(school.id, params.id);

  return (
    <StudentExitClient
      workspace={workspace}
      userRole={ctx.role}
      currentUserId={ctx.userId}
    />
  );
}
