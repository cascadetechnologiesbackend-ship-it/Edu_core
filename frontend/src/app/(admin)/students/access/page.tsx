import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { StudentAccessClient } from "./StudentAccessClient";
import type { StudentAccessQueueItem } from "./actions";

export default async function StudentAccessPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/students", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });

  if (
    !access.allowed ||
    !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(auth.user.role)
  ) {
    redirect(access.redirectUrl || "/students");
  }

  const res = await serverTrpcQuery<{
    success: true;
    items: StudentAccessQueueItem[];
  }>("students.access.getQueue");

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <StudentAccessClient initialItems={res.items} />
    </div>
  );
}
