import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { GradeRulesManager } from "./GradeRulesManager";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Grading Configuration | SchoolMitra ERP",
};

const CLASS_GROUPS = [
  { value: "NURSERY_UKG", label: "Nursery / LKG / UKG" },
  { value: "CLASS_1_5", label: "Class 1 – 5" },
  { value: "CLASS_6_8", label: "Class 6 – 8" },
  { value: "CLASS_9_10", label: "Class 9 – 10" },
  { value: "CLASS_11_12", label: "Class 11 – 12" },
] as const;

export default async function GradingSettingsPage() {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id || !authData?.user?.schoolId) redirect("/login");

  const access = assertRouteAccess(authData.user.role, "/settings/grading", {
    id: authData.user.id,
    email: authData.user.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  let pageData: { schoolId: string; existingRules: any[] } | null = null;
  try {
    pageData = await serverTrpcQuery("settings.grading.getPageData");
  } catch {
    pageData = null;
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">
          Grading Configuration
        </h1>
        <p className="text-sm text-gray-500">
          Configure grade boundaries for each class group. These rules power
          automatic grade calculation when teachers enter marks.
        </p>
      </div>

      {pageData?.schoolId ? (
        <GradeRulesManager
          schoolId={pageData.schoolId}
          classGroups={CLASS_GROUPS}
          existingRules={pageData.existingRules}
        />
      ) : (
        <div className="p-8 text-center text-gray-500">
          No school found. Please complete school setup first.
        </div>
      )}
    </div>
  );
}
