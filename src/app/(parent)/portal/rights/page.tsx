export const dynamic = "force-dynamic";

import Link from "next/link";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import RightsPortalClient from "./RightsPortalClient";

export default async function RightsPage() {
  let data: any;
  try {
    data = await serverTrpcQuery("parent.getPortalRightsPageData");
  } catch {
    data = { unauthenticated: true };
  }

  if (data.unauthenticated) {
    return <div className="p-6">Please log in to manage subject rights.</div>;
  }

  if (data.restricted) {
    return (
      <div className="p-6">
        <h2 className="text-xl font-bold text-red-650">Access Restricted</h2>
        <p className="text-muted-foreground mt-2">
          No students linked to your account.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">
            Data Subject Rights Portal
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            DPDP Act 2023 Sections 11–14 — Exercise your rights to access, correction, erasure, or grievances.
          </p>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto p-1.5 rounded-2xl bg-muted/40 border border-border/40 no-scrollbar text-xs w-fit">
          <Link
            href="/portal"
            className="px-3.5 py-2 min-h-[40px] flex items-center rounded-xl font-semibold text-muted-foreground hover:text-foreground whitespace-nowrap transition"
          >
            Fees &amp; Dues
          </Link>
          <Link
            href="/portal/report-cards"
            className="px-3.5 py-2 min-h-[40px] flex items-center rounded-xl font-semibold text-muted-foreground hover:text-foreground whitespace-nowrap transition"
          >
            Report Cards
          </Link>
          <Link
            href="/portal/consent"
            className="px-3.5 py-2 min-h-[40px] flex items-center rounded-xl font-semibold text-muted-foreground hover:text-foreground whitespace-nowrap transition"
          >
            Consent Center
          </Link>
          <Link
            href="/parent/documents"
            className="px-3.5 py-2 min-h-[40px] flex items-center rounded-xl font-semibold text-muted-foreground hover:text-foreground whitespace-nowrap transition"
          >
            Documents
          </Link>
          <span className="px-3.5 py-2 min-h-[40px] flex items-center rounded-xl font-bold bg-card text-[#008299] dark:text-[#30B0C7] shadow-sm whitespace-nowrap">
            Subject Rights
          </span>
        </div>
      </div>

      <RightsPortalClient
        students={data.studentsWithNames}
        initialRequests={data.requests}
        initialGrievances={data.grievances}
      />
    </div>
  );
}
