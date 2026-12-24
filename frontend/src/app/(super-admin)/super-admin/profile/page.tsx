export const dynamic = "force-dynamic";

import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSelfProfileAction } from "@/app/actions/profile";
import { UserProfileView } from "@/components/profile/UserProfileView";
import { requireSuperAdminPlatformPage } from "@/lib/superAdminPageGuard";

export const metadata = {
  title: "Platform Administrator Profile | SchoolMitra ERP",
  description: "View and manage super admin credentials and preferences.",
};

export default async function SuperAdminProfilePage() {
  await requireSuperAdminPlatformPage("/super-admin/profile");

  const result = await getSelfProfileAction();

  if (!result.success || !result.profile) {
    redirect("/login");
  }

  return (
    <div className="p-6 md:p-8">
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
