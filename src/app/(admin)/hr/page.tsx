import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import HRDashboardClient from "./HRDashboardClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "HR & Staff Hub | SchoolMitra ERP",
  description:
    "Universal hub for staff management, allocations, leaves, payroll, and structure",
};

export default async function HRPage() {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id) {
    redirect("/login");
  }

  const schoolId = authData.user.schoolId;
  if (!schoolId) {
    redirect("/super-admin/dashboard");
  }

  const role = authData.user.role;
  if (role === "TEACHER") {
    redirect("/dashboard");
  }

  const access = assertRouteAccess(role, "/hr", {
    id: authData.user.id,
    email: authData.user.email,
    schoolId,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const data = await serverTrpcQuery<{
    activeYear: any;
    school: any;
    staffList: any[];
    departments: any[];
    designations: any[];
    leaveTypes: any[];
    leaveRequests: any[];
    salaryTemplates: any[];
    payrollRuns: any[];
    allocStats: {
      totalSections: number;
      sectionsWithClassTeacher: number;
      sectionsWithoutClassTeacher: number;
      uniqueSubjectAllocatedTeachers: number;
    };
    teacherAllocSummary: Record<
      string,
      { classTeacherOf: string[]; subjectCount: number }
    >;
  }>("hr.getDashboardData");

  return (
    <HRDashboardClient
      session={{ user: authData.user }}
      activeYear={data.activeYear ?? null}
      school={data.school ?? null}
      staffList={data.staffList}
      departments={data.departments}
      designations={data.designations}
      leaveTypes={data.leaveTypes}
      leaveRequests={data.leaveRequests}
      salaryTemplates={data.salaryTemplates}
      payrollRuns={data.payrollRuns}
      allocStats={data.allocStats}
      teacherAllocSummary={data.teacherAllocSummary}
    />
  );
}
