import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { EnrollmentClient } from "./EnrollmentClient";

export const metadata: Metadata = {
  title: "Student Subject & Elective Enrollments | SchoolMitra ERP",
  description:
    "Manage student subject enrollments and elective selections for examinations and academics",
};

export const dynamic = "force-dynamic";

export default async function StudentEnrollmentsPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await withDataPhaseTiming("/exams/setup/enrollments", async () => {
    return await serverTrpcQuery<{
      classes: Array<{ id: string; gradeLevel: string }>;
      sections: Array<{ id: string; classId: string; name: string }>;
      canManage: boolean;
    }>("exams.getEnrollmentsPageData");
  });

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <EnrollmentClient
        classes={data.classes}
        sections={data.sections}
        canManage={data.canManage}
      />
    </div>
  );
}
