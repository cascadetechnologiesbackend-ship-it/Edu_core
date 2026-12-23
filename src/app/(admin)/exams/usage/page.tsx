import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { UsageAnalyticsClient, type SerializedUsageEvent } from "./UsageAnalyticsClient";
import Link from "next/link";
import { ArrowLeft, Activity, Sparkles } from "lucide-react";

export const metadata: Metadata = {
  title: "Examination Telemetry & Heat Map | SchoolMitra ERP",
  description:
    "First-party element-level heat map analytics and frequency metrics for the examination subsystem",
};

export const dynamic = "force-dynamic";

export default async function ExamsUsagePage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams/usage", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  let data: { events: SerializedUsageEvent[]; schoolName: string };
  try {
    data = await withDataPhaseTiming("/exams/usage", async () => {
      return await serverTrpcQuery<{
        events: SerializedUsageEvent[];
        schoolName: string;
      }>("exams.getUsagePageData");
    });
  } catch {
    redirect("/exams/dashboard?error=UnauthorizedUsageAnalytics");
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-8">
      <div className="flex items-center gap-2 text-xs font-semibold text-gray-500 dark:text-muted-foreground">
        <Link
          href="/exams/dashboard"
          className="hover:text-indigo-600 dark:hover:text-indigo-400 flex items-center gap-1 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Examinations Dashboard</span>
        </Link>
        <span>/</span>
        <span className="text-gray-900 dark:text-white">
          Interaction Telemetry &amp; Heat Map
        </span>
      </div>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 dark:border-border/40 pb-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-1">
            <Activity className="w-4 h-4" />
            <span>First-Party Telemetry (UX-R62)</span>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-gray-900 dark:text-white">
            Examination Telemetry &amp; Element Heat Map
          </h1>
          <p className="text-sm text-gray-500 dark:text-muted-foreground mt-1">
            Measured usage density and interaction frequency guiding ergonomic positioning across examination workflows.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/exams/analytics"
            className="inline-flex items-center gap-2 bg-card border border-gray-200 dark:border-border/40 text-gray-700 dark:text-foreground hover:bg-gray-50 dark:hover:bg-muted/60/50 px-4 py-2.5 rounded-lg font-medium text-sm transition-all"
          >
            <span>Cohort Performance</span>
          </Link>
          <Link
            href="/exams/dashboard"
            className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 rounded-lg font-medium text-sm transition-all shadow-sm"
          >
            <Sparkles className="w-4 h-4" />
            <span>Operations Center</span>
          </Link>
        </div>
      </div>

      <UsageAnalyticsClient events={data.events} schoolName={data.schoolName} />
    </div>
  );
}
