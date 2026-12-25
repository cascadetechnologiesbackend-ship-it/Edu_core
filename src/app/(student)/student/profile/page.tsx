export const dynamic = "force-dynamic";

import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getBackendServerAuth } from "@/lib/serverApiClient";
import { getSelfProfileAction } from "@/app/actions/profile";
import { UserProfileView } from "@/components/profile/UserProfileView";

export const metadata = {
  title: "Student Profile | SchoolMitra ERP",
  description: "View and manage student credentials, emergency contact and profile details.",
};

export default async function StudentProfilePage() {
  const authRes = await getBackendServerAuth();
  if (authRes?.user?.role === "PARENT") {
    redirect("/parent/dashboard");
  }
  const result = await getSelfProfileAction();

  if (!result.success || !result.profile) {
    redirect("/login");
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
