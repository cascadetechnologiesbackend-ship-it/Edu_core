import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { AdmitCardClient } from "./AdmitCardClient";
import Link from "next/link";
import { ArrowLeft, FileCheck2 } from "lucide-react";

export const metadata: Metadata = {
  title: "Admit Cards & Hall Tickets | SchoolMitra ERP",
  description:
    "Configure hall tickets, manage fee clearance gates, and student holds",
};

export const dynamic = "force-dynamic";

export default async function AdmitCardsAdminPage({
  searchParams,
}: {
  searchParams: { examId?: string };
}) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams/admit-cards", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await withDataPhaseTiming("/exams/admit-cards", async () => {
    return await serverTrpcQuery<{
      examsList: any[];
      selectedExamId: string;
      isBoardExam: boolean;
      isPrincipalOrSuperAdmin: boolean;
      classList: any[];
      settings: any;
      studentsList: any[];
      jobsList: any[];
    }>(
      "exams.getAdmitCardsPageData",
      searchParams.examId ? { examId: searchParams.examId } : {},
    );
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-4 md:p-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/40 pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/exams/dashboard"
            className="p-2 rounded-xl bg-card border border-border/40 text-muted-foreground hover:text-white transition"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400">
                <FileCheck2 className="w-5 h-5" />
              </span>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Admit Cards &amp; Hall Tickets
              </h1>
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              Configure download schedules, fee &amp; 75% attendance gates, bulk ZIP generation, and student holds
            </p>
          </div>
        </div>
        {data.selectedExamId ? (
          <Link
            href={`/exams/${data.selectedExamId}/seating`}
            prefetch={false}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-indigo-400/40 bg-indigo-500/10 text-indigo-300 hover:bg-indigo-500/20 text-xs font-semibold shrink-0"
          >
            Room Seating &amp; Grids &rarr;
          </Link>
        ) : null}
      </div>

      <AdmitCardClient
        exams={data.examsList}
        selectedExamId={data.selectedExamId}
        isBoardExam={Boolean(data.isBoardExam)}
        isPrincipalOrSuperAdmin={Boolean(data.isPrincipalOrSuperAdmin)}
        classes={data.classList}
        settings={data.settings}
        students={data.studentsList}
        initialJobs={data.jobsList ?? []}
      />
    </div>
  );
}
