import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import {
  ResultSettingsClient,
  type ResultSettingsData,
} from "./ResultSettingsClient";
import Link from "next/link";
import { ArrowLeft, ShieldAlert } from "lucide-react";

export const metadata: Metadata = {
  title: "Result Release Gate & Policies | SchoolMitra ERP",
  description:
    "Configure scheduled release times, fee defaulter locks, and public portal visibility",
};

export const dynamic = "force-dynamic";

export default async function ResultSettingsPage({
  searchParams,
}: {
  searchParams: { setupId?: string };
}) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(
    authRes.user.role,
    "/exams/report-cards/settings",
    {
      id: authRes.user.id,
      email: authRes.user.email ?? undefined,
      schoolId: authRes.school.id,
    },
  );
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await withDataPhaseTiming(
    "/exams/report-cards/settings",
    async () => {
      return await serverTrpcQuery<{
        setups: any[];
        selectedSetupId: string;
        settings: ResultSettingsData | null;
      }>(
        "exams.getResultSettingsPageData",
        searchParams.setupId ? { setupId: searchParams.setupId } : {},
      );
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
              <span className="p-1.5 rounded-lg bg-purple-500/10 border border-purple-500/20 text-purple-600 dark:text-purple-400">
                <ShieldAlert className="w-5 h-5" />
              </span>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Result Release Gate &amp; Visibility Policies
              </h1>
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              Configure scheduled publication, emergency withhold, fee defaulter locks, and public lookup
            </p>
          </div>
        </div>
      </div>

      <ResultSettingsClient
        setups={data.setups}
        selectedSetupId={data.selectedSetupId}
        initialSettings={data.settings}
      />
    </div>
  );
}
