export const dynamic = "force-dynamic";

import Link from "next/link";
import { redirect } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import { ParentFeedContainer } from "@/components/parent/ParentFeedContainer";

export const metadata = {
  title: "Parent Companion Feed | SchoolMitra ERP",
  description:
    "High-intent event-driven feed for student attendance, fees, transit, and academics.",
};

export default async function ParentDashboardPage({
  searchParams,
}: {
  searchParams?: { studentId?: string; locale?: string };
}) {
  let data: any;
  try {
    data = await serverTrpcQuery("parent.getDashboardData", {
      ...(searchParams?.studentId ? { studentId: searchParams.studentId } : {}),
      ...(searchParams?.locale ? { locale: searchParams.locale } : {}),
    });
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.includes("UNAUTHORIZED") || msg.includes("401")) {
      redirect("/login");
    }
    throw err;
  }

  if (data.empty) {
    if (data.isPreviewNonParent) {
      return (
        <div className="py-12 text-center" data-testid="admin-preview-prompt">
          <h2 className="text-base font-semibold text-slate-200">
            Parent Companion Feed Preview
          </h2>
          <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
            Please specify an active student ID via{" "}
            <code className="text-emerald-400 font-mono">?studentId=</code> to
            preview their personalized companion feed.
          </p>
        </div>
      );
    }
    return (
      <div className="py-12 text-center">
        <h2 className="text-base font-semibold text-slate-200">
          No Student Profile Linked
        </h2>
        <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
          No active student is linked to your parent account. Please contact the
          school administrative office.
        </p>
      </div>
    );
  }

  let apaarConsentPending = false;
  if (data.currentStudent?.id && !data.isPreviewNonParent) {
    try {
      const apaarStatus = await serverTrpcQuery<any>(
        "parent.getWardApaarConsentStatus",
        { studentId: data.currentStudent.id },
      );
      apaarConsentPending = apaarStatus?.apaarConsentStatus === "NOT_COLLECTED";
    } catch {
      apaarConsentPending = false;
    }
  }

  const activeLocale =
    searchParams?.locale === "kn" || data.locale === "kn"
      ? "kn"
      : searchParams?.locale === "hi" || data.locale === "hi"
        ? "hi"
        : "en";

  return (
    <div className="py-2 space-y-4">
      {apaarConsentPending && data.currentStudent?.id && (
        <Link
          href={`/parent/consent/apaar?studentId=${encodeURIComponent(data.currentStudent.id)}&locale=${activeLocale}`}
          prefetch={false}
          className="flex items-center justify-between rounded-2xl border border-blue-500/30 bg-blue-500/10 px-4 py-3.5 hover:bg-blue-500/15 transition-colors"
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">
              Action Needed: APAAR ID Consent for{" "}
              {data.currentStudent.fullName || data.currentStudent.name || "your child"}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Optional Ministry of Education student locker ID · Takes 1 minute
            </p>
          </div>
          <span className="text-xs font-semibold text-blue-600 dark:text-blue-400 shrink-0 ml-3">
            Review →
          </span>
        </Link>
      )}
      <ParentFeedContainer
        initialCards={data.initialCards}
        currentStudent={data.currentStudent}
        availableStudents={data.availableStudents}
        locale={data.locale || "en"}
        tenantScope={data.tenantScope}
      />
      <Link
        href="/parent/bus"
        prefetch={false}
        className="flex items-center justify-between rounded-2xl border border-indigo-500/25 bg-slate-900/80 px-4 py-3.5 hover:bg-slate-900 transition-colors"
      >
        <div>
          <p className="text-sm font-semibold text-white">
            {searchParams?.locale === "hi"
              ? "लाइव बस GPS और परिवहन"
              : "Live Bus GPS & Transport"}
          </p>
          <p className="text-xs text-slate-400 mt-0.5">
            {searchParams?.locale === "hi"
              ? "बस की लाइव लोकेशन देखें या स्कूल परिवहन के लिए आवेदन करें"
              : "Track live bus location or opt in for school transport"}
          </p>
        </div>
        <span className="text-xs font-semibold text-indigo-400 shrink-0 ml-3">
          {searchParams?.locale === "hi" ? "खोलें →" : "Open →"}
        </span>
      </Link>
    </div>
  );
}
