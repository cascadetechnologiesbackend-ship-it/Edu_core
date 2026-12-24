export const dynamic = "force-dynamic";

import { Suspense } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import { ChildProfileView } from "@/components/parent/ChildProfileView";
import { getSelfProfileAction } from "@/app/actions/profile";
import { UserProfileView } from "@/components/profile/UserProfileView";

export const metadata = {
  title: "Profile & Records | Parent Companion",
  description:
    "View child records, attendance, fee ledger, transport, statutory documents, and your guardian profile.",
};

export default async function ParentProfilePage({
  searchParams,
}: {
  searchParams?: { studentId?: string; view?: string; tab?: string };
}) {
  const isGuardianView =
    searchParams?.view === "guardian" ||
    (!searchParams?.view && searchParams?.tab === "guardian");

  const switcherBar = (
    <div className="px-4 pt-3 pb-1 flex justify-center">
      <div className="inline-flex rounded-xl border border-border/60 bg-muted/40 p-1 shadow-xs">
        <Link
          href={
            searchParams?.studentId
              ? `/parent/profile?view=child&studentId=${encodeURIComponent(searchParams.studentId)}`
              : "/parent/profile?view=child"
          }
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
            !isGuardianView
              ? "bg-card text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          Child Profile
        </Link>
        <Link
          href="/parent/profile?view=guardian"
          className={`px-4 py-1.5 rounded-lg text-xs font-semibold transition ${
            isGuardianView
              ? "bg-card text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          My Profile
        </Link>
      </div>
    </div>
  );

  if (isGuardianView) {
    const result = await getSelfProfileAction();
    if (result.success && result.profile) {
      return (
        <div className="space-y-2 pb-6">
          {switcherBar}
          <div className="px-4 md:px-8">
            <Suspense fallback={<div className="py-12 text-center text-xs text-muted-foreground">Loading profile…</div>}>
              <UserProfileView
                initialProfile={result.profile}
                initialCompleteness={result.completeness!}
                initialReadOnlyDetails={result.readOnlyDetails}
                initialSecurity={result.security}
                initialSchoolSummary={result.schoolSummary}
              />
            </Suspense>
          </div>
        </div>
      );
    }
  }

  let data: any;
  try {
    data = await serverTrpcQuery(
      "parent.getProfilePageData",
      searchParams?.studentId ? { studentId: searchParams.studentId } : undefined,
    );
  } catch (err: any) {
    const msg = String(err?.message || "");
    if (msg.includes("UNAUTHORIZED") || msg.includes("401")) {
      redirect("/login");
    }
    throw err;
  }

  if (data.empty) {
    redirect("/parent/dashboard");
  }

  return (
    <div className="py-2 space-y-2">
      {switcherBar}
      <ChildProfileView
        student={data.student}
        availableStudents={data.availableStudents}
        attendanceSummary={data.attendanceSummary}
        busPass={data.busPassInfo}
        feesSummary={data.feesSummary}
        documentsSummary={data.documentsSummary}
        guardian={data.guardian}
      />
    </div>
  );
}
