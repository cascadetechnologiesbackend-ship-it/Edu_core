export const dynamic = "force-dynamic";

import Link from "next/link";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import ConsentPortalClient from "./ConsentPortalClient";

export default async function ConsentPage() {
  let data: any;
  try {
    data = await serverTrpcQuery("parent.getPortalConsentPageData");
  } catch {
    data = { unauthenticated: true };
  }

  if (data.unauthenticated) {
    return <div className="p-6">Please log in to view consent records.</div>;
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
            Parent Consent Center
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            DPDP Act 2023 Compliance — Manage consent settings and verify data processing choices.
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
          <span className="px-3.5 py-2 min-h-[40px] flex items-center rounded-xl font-bold bg-card text-[#008299] dark:text-[#30B0C7] shadow-sm whitespace-nowrap">
            Consent Center
          </span>
          <Link
            href="/parent/documents"
            className="px-3.5 py-2 min-h-[40px] flex items-center rounded-xl font-semibold text-muted-foreground hover:text-foreground whitespace-nowrap transition"
          >
            Documents
          </Link>
          <Link
            href="/portal/rights"
            className="px-3.5 py-2 min-h-[40px] flex items-center rounded-xl font-semibold text-muted-foreground hover:text-foreground whitespace-nowrap transition"
          >
            Subject Rights
          </Link>
        </div>
      </div>

      <ConsentPortalClient
        students={data.studentsWithNames}
        purposes={data.purposes}
        initialConsentRecords={data.latestRecords}
      />
    </div>
  );
}
