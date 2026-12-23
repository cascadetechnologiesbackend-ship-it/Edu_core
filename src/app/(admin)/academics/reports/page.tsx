import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import ReportsClient from "./ReportsClient";

export const metadata: Metadata = {
  title: "Academic Reports — SchoolMitra ERP",
  description:
    "Operational academic reports: syllabus coverage, teacher workload, and assignments",
};

export default async function AcademicReportsPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id || !auth?.user?.schoolId) {
    redirect("/login");
  }

  const data = await serverTrpcQuery<{
    allClasses: any[];
    activeYearName: string;
    initialWorkload: any[];
  }>("academics.reports.getPageData");

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <ReportsClient
        classes={data.allClasses as any}
        activeYearName={data.activeYearName}
        initialTeacherWorkload={data.initialWorkload as any}
      />
    </div>
  );
}
