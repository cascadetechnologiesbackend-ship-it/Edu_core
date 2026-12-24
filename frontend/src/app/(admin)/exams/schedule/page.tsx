import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { ScheduleClient } from "./ScheduleClient";
import Link from "next/link";
import { ArrowLeft, Calendar } from "lucide-react";

export const metadata: Metadata = {
  title: "Datesheets & Schedules | SchoolMitra ERP",
  description:
    "Manage subject schedules, timings, and component marks distributions",
};

export const dynamic = "force-dynamic";

export default async function ExamSchedulePage({
  searchParams,
}: {
  searchParams: { examId?: string };
}) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await withDataPhaseTiming("/exams/schedule", async () => {
    return await serverTrpcQuery<{
      examsList: any[];
      selectedExamId: string;
      classList: any[];
      subjectList: any[];
      componentsList: any[];
      schedulesList: any[];
      distributionsList: any[];
    }>(
      "exams.getScheduleData",
      searchParams.examId ? { examId: searchParams.examId } : {},
    );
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
            <Calendar className="w-6 h-6 text-indigo-600 dark:text-indigo-400" />
            <span>Datesheets &amp; Timetables</span>
          </h1>
          <p className="text-xs text-gray-500 dark:text-muted-foreground">
            Stage 2: Configure subject examination dates, session timings, passing criteria, and sub-component distributions.
          </p>
        </div>
        {data.selectedExamId ? (
          <Link
            href={`/exams/${data.selectedExamId}/seating`}
            prefetch={false}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300 text-xs font-semibold shrink-0"
          >
            Room Seating &amp; Hall Tickets &rarr;
          </Link>
        ) : null}
      </div>

      <ScheduleClient
        exams={data.examsList}
        selectedExamId={data.selectedExamId}
        classes={data.classList}
        subjects={data.subjectList}
        components={data.componentsList}
        schedules={data.schedulesList}
        distributions={data.distributionsList}
      />
    </div>
  );
}
