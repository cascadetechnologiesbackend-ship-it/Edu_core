import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { SetupBuilderClient } from "./SetupBuilderClient";
import Link from "next/link";
import { ArrowLeft, SlidersHorizontal } from "lucide-react";

export const metadata: Metadata = {
  title: "Report Card Framework Setups | SchoolMitra ERP",
  description:
    "Configure report card structures, assessment weightages, and grading templates",
};

export const dynamic = "force-dynamic";

export default async function ReportCardSetupsPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(
    authRes.user.role,
    "/exams/report-cards/setups",
    {
      id: authRes.user.id,
      email: authRes.user.email ?? undefined,
      schoolId: authRes.school.id,
    },
  );
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await withDataPhaseTiming(
    "/exams/report-cards/setups",
    async () => {
      return await serverTrpcQuery<{
        activeYear: { id: string; label: string };
        examsList: any[];
        existingSetups: any[];
      }>("exams.getReportCardSetupsPageData");
    },
  );

  return (
    <div className="space-y-6 max-w-5xl mx-auto p-4 md:p-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/40 pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/exams/report-cards"
            className="p-2 rounded-xl bg-card border border-border/40 text-muted-foreground hover:text-white transition"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400">
                <SlidersHorizontal className="w-5 h-5" />
              </span>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Report Card Framework Setups
              </h1>
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              Configure term combinations, weightage distributions, and holistic grading templates
            </p>
          </div>
        </div>
      </div>

      <SetupBuilderClient
        activeYear={data.activeYear}
        exams={data.examsList}
        existingSetups={data.existingSetups}
      />
    </div>
  );
}
