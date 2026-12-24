export const dynamic = "force-dynamic";

import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSelfProfileAction } from "@/app/actions/profile";
import { UserProfileView } from "@/components/profile/UserProfileView";

export const metadata = {
  title: "Educator Profile | SchoolMitra ERP",
  description: "View and manage teacher identity, credentials, contact information and profile completeness.",
};

export default async function TeacherProfilePage() {
  const result = await getSelfProfileAction();

  if (!result.success || !result.profile) {
    if (result.error === "Unauthorized") {
      redirect("/login");
    }
    return (
      <div className="p-6 rounded-md bg-card border border-border text-sm text-muted-foreground">
        Unable to load profile: {result.error || "Unknown error"}
      </div>
    );
  }

  return (
    <div className="p-4 md:p-8">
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
  );
}
