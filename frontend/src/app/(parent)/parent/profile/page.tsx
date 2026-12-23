export const dynamic = "force-dynamic";

import { redirect } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import { ChildProfileView } from "@/components/parent/ChildProfileView";
import { getSelfProfileAction } from "@/app/actions/profile";
import { UserProfileView } from "@/components/profile/UserProfileView";

export const metadata = {
  title: "Child Profile & Records | Parent Companion",
  description:
    "View child records, attendance, fee ledger, transport, and statutory documents.",
};

export default async function ParentProfilePage({
  searchParams,
}: {
  searchParams?: { studentId?: string; tab?: string };
}) {
  if (searchParams?.tab === "guardian") {
    const result = await getSelfProfileAction();
    if (result.success && result.profile) {
      return (
        <div className="p-4 md:p-8">
          <UserProfileView
            initialProfile={result.profile}
            initialCompleteness={result.completeness!}
            initialReadOnlyDetails={result.readOnlyDetails}
          />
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
    <div className="py-2">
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
