export const dynamic = "force-dynamic";

import Link from "next/link";
import React from "react";
import { ShieldCheck } from "lucide-react";
import { getUnifiedParentWorkflows } from "./actions";
import { WorkflowsHubClient } from "./WorkflowsHubClient";

export const metadata = {
  title: "Requests & Records | SchoolMitra ERP",
  description: "One unified hub tracking all parent-initiated requests, applications, and decisions.",
};

export default async function ParentMorePage({
  searchParams,
}: {
  searchParams?: { studentId?: string; locale?: string; type?: string };
}) {
  const result = await getUnifiedParentWorkflows(searchParams?.studentId);
  const activeWardId = searchParams?.studentId || result.wards?.[0]?.id || "";
  const locale =
    searchParams?.locale === "kn"
      ? "kn"
      : searchParams?.locale === "hi"
        ? "hi"
        : "en";

  return (
    <div className="space-y-4">
      {/* Persistent DPDP Access: APAAR Consent & Receipt */}
      <Link
        href={
          activeWardId
            ? `/parent/consent/apaar?studentId=${encodeURIComponent(activeWardId)}&locale=${locale}`
            : `/parent/consent/apaar?locale=${locale}`
        }
        prefetch={false}
        className="flex items-center justify-between rounded-2xl border border-border/60 bg-card px-4 py-3.5 hover:bg-muted/40 transition-colors"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">
              APAAR Consent &amp; Receipt
            </p>
            <p className="text-xs text-muted-foreground truncate">
              Download signed Annexure-1 PDF or withdraw consent anytime
            </p>
          </div>
        </div>
        <span className="text-xs font-semibold text-blue-600 dark:text-blue-400 shrink-0 ml-3">
          Open →
        </span>
      </Link>

      <WorkflowsHubClient
        initialItems={result.items}
        wards={result.wards}
        locale={searchParams?.locale || "en"}
      />
    </div>
  );
}
