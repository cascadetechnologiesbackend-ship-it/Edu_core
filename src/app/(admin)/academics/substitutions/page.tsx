import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import {
  SubstitutionWorkbenchClient,
  type AvailableTeacherOption,
  type ExistingSubstitutionItem,
  type UncoveredPeriodItem,
} from "./SubstitutionWorkbenchClient";

export const metadata: Metadata = {
  title: "Substitution Workbench",
  description:
    "Assign and confirm substitute teachers for absent faculty periods.",
};

export default async function SubstitutionsWorkbenchPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }
  if (
    !["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "VICE_PRINCIPAL"].includes(
      auth.user.role,
    )
  ) {
    redirect("/dashboard");
  }

  const data = await serverTrpcQuery<{
    todayIso: string;
    todayDayOfWeek: string;
    uncoveredPeriods: UncoveredPeriodItem[];
    existingSubstitutions: ExistingSubstitutionItem[];
    availableTeachers: AvailableTeacherOption[];
  }>("timetable.getSubstitutionsPageData");

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Substitution Workbench
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            Assign and confirm substitute teachers for {data.todayIso} (
            {data.todayDayOfWeek}).
          </p>
        </div>
        <Link
          href="/dashboard"
          className="text-xs font-medium text-semantic-interactive hover:underline"
        >
          ← Back to Dashboard
        </Link>
      </div>

      <SubstitutionWorkbenchClient
        todayIso={data.todayIso}
        uncoveredPeriods={data.uncoveredPeriods}
        existingSubstitutions={data.existingSubstitutions}
        availableTeachers={data.availableTeachers}
      />
    </div>
  );
}
