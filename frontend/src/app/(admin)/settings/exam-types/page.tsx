import Link from "next/link";
import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { ExamTypesList } from "./ExamTypesList";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Exam Types Settings | SchoolMitra ERP",
  description:
    "Configure institutional exam types, assessment categories, and grading rules.",
};

export default async function ExamTypesSettingsPage() {
  const authData = await getBackendServerAuth();
  if (!authData?.user?.id) redirect("/login");

  const access = assertRouteAccess(authData.user.role, "/settings/exam-types", {
    id: authData.user.id,
    email: authData.user.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  let allTypes: any[] = [];
  if (authData.user.schoolId) {
    try {
      const data = await serverTrpcQuery<{ examTypes: any[] }>(
        "settings.examTypes.list",
      );
      allTypes = data.examTypes || [];
    } catch {
      allTypes = [];
    }
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-8">
      <div>
        <div className="flex items-center gap-3">
          <Link
            href="/settings"
            className="text-sm text-[#007AFF] dark:text-[#0A84FF] hover:underline"
          >
            ← Settings
          </Link>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground mt-2">
          Exam Types Settings
        </h1>
        <p className="text-sm text-gray-500">
          Configure exam weightages and codes. These categories appear when
          creating new exams.
        </p>
      </div>

      <ExamTypesList initialExamTypes={allTypes} />
    </div>
  );
}
