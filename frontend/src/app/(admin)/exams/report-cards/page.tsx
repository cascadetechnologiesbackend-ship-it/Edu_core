import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import { ReportCardsClient, type SnapshotItem } from "./ReportCardsClient";
import Link from "next/link";
import { ArrowLeft, Award, SlidersHorizontal, ShieldAlert } from "lucide-react";

export const metadata: Metadata = {
  title: "Report Cards & Result Snapshots | SchoolMitra ERP",
  description:
    "Generate immutable result snapshots, calculate ranks, and issue topper certificates",
};

export const dynamic = "force-dynamic";

export default async function ReportCardsAdminPage({
  searchParams,
}: {
  searchParams: { setupId?: string; classId?: string };
}) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams/report-cards", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await withDataPhaseTiming("/exams/report-cards", async () => {
    return await serverTrpcQuery<{
      setups: any[];
      selectedSetupId: string;
      classes: any[];
      selectedClassId: string;
      snapshots: SnapshotItem[];
      settings: any;
    }>("exams.getReportCardsPageData", {
      ...(searchParams.setupId ? { setupId: searchParams.setupId } : {}),
      ...(searchParams.classId ? { classId: searchParams.classId } : {}),
    });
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
                <Award className="w-5 h-5" />
              </span>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Report Cards &amp; Result Snapshots
              </h1>
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              Freeze immutable result snapshots, calculate class ranks, and issue topper certificates
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href="/exams/report-cards/setups"
            className="px-4 py-2 rounded-xl bg-card border border-border/40 text-muted-foreground hover:text-white text-xs font-semibold flex items-center gap-2 transition"
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>Framework Setups</span>
          </Link>
          <Link
            href={(`/exams/report-cards/settings${data.selectedSetupId ? `?setupId=${data.selectedSetupId}` : ""}`) as any}
            className="px-4 py-2 rounded-xl bg-card border border-border/40 text-muted-foreground hover:text-white text-xs font-semibold flex items-center gap-2 transition"
          >
            <ShieldAlert className="w-4 h-4" />
            <span>Release Policies</span>
          </Link>
        </div>
      </div>

      <ReportCardsClient
        setups={data.setups}
        selectedSetupId={data.selectedSetupId}
        classes={data.classes}
        selectedClassId={data.selectedClassId}
        snapshots={data.snapshots}
        settings={data.settings}
      />
    </div>
  );
}
