import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { ExamManageClient } from "./ExamManageClient";
import Link from "next/link";
import { ArrowLeft, SlidersHorizontal } from "lucide-react";

export const metadata: Metadata = {
  title: "Exam Setup & Configurations | SchoolMitra ERP",
  description:
    "Configure examinations, components, cocurricular areas, and grading rules",
};

export const dynamic = "force-dynamic";

export default async function ExamManagePage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await withDataPhaseTiming("/exams/manage", async () => {
    return await serverTrpcQuery<{
      schoolId: string;
      activeYear: { id: string; label: string } | null;
      board: string;
      classes: any[];
      examTypes: any[];
      exams: any[];
      cocurricularAreas: any[];
      gradeRules: any[];
    }>("exams.getManageData");
  });

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between border-b border-gray-200 dark:border-border/40 pb-5">
        <div className="space-y-1">
          <Link
            href="/exams/dashboard"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 hover:text-gray-900 dark:text-muted-foreground dark:hover:text-white transition-colors mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Dashboard</span>
          </Link>
          <h1 className="text-2xl font-extrabold tracking-tight text-gray-900 dark:text-white flex items-center gap-2">
            <SlidersHorizontal className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
            <span>Examination Setup &amp; Standards</span>
          </h1>
          <p className="text-xs text-gray-500 dark:text-muted-foreground">
            Define exam terms, weightages, sub-components, co-curricular metrics, and grading brackets.
          </p>
        </div>
      </div>

      <ExamManageClient
        schoolId={data.schoolId}
        activeYearId={data.activeYear?.id || ""}
        board={data.board}
        classes={data.classes}
        examTypes={data.examTypes}
        exams={data.exams}
        cocurricularAreas={data.cocurricularAreas}
        gradeRules={data.gradeRules}
      />
    </div>
  );
}
