import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import AmsHubClient from "./components/AmsHubClient";

export const metadata: Metadata = {
  description:
    "Class-centric academic hub for classes, sections, subjects, timetables, and curriculum.",
};

export default async function AcademicsPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/academics", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const role = auth.user.role;
  const userId = auth.user.id;
  const isAdmin = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(role);

  const data = await withDataPhaseTiming("/academics", async () =>
    serverTrpcQuery<{
      activeYear: any;
      teachersList: any[];
      classroomsList: any[];
      subjectsList: any[];
      mappingsList: any[];
      pendingSubstitutionsCount: number;
      roomsList: any[];
      timetableCountByClass?: Record<string, number>;
    }>("academics.getHubPageData"),
  );

  return (
    <div className="space-y-6">
      <AmsHubClient
        activeYear={data.activeYear as any}
        classrooms={data.classroomsList as any}
        subjects={data.subjectsList as any}
        mappings={data.mappingsList as any}
        teachers={data.teachersList as any}
        rooms={data.roomsList as any}
        timetableCountByClass={data.timetableCountByClass}
        pendingSubstitutionsCount={data.pendingSubstitutionsCount}
        role={role}
        userId={userId}
        isAdmin={isAdmin}
      />
    </div>
  );
}
