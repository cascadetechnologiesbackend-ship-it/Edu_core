import { redirect } from "next/navigation";
import { AdmissionsWizard } from "./AdmissionsWizard";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import type { IntakeGradeSeatSummaryResult } from "./actions";

interface NewAdmissionWizardData {
  privacyNoticeVersion: string;
  consentPurposes: any[];
  availableGrades: Array<{ grade: string; displayName: string }>;
  academicYearId?: string | undefined;
  initialSeatSummary?: IntakeGradeSeatSummaryResult | undefined;
  schoolName?: string | undefined;
  schoolUdiseCode?: string | null | undefined;
}

export default async function NewAdmissionPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/admissions", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const data = await serverTrpcQuery<NewAdmissionWizardData>(
    "admissions.getNewWizardData",
  );

  return (
    <div className="max-w-4xl mx-auto p-6">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
          New Admission
        </h1>
        <p className="text-gray-500 mt-1">
          Complete the 5-step intake wizard to register and prepare an applicant
          for enrollment.
        </p>
      </div>

      <AdmissionsWizard
        privacyNoticeVersion={data.privacyNoticeVersion || "1.0"}
        consentPurposes={data.consentPurposes}
        availableGrades={data.availableGrades}
        academicYearId={data.academicYearId}
        initialSeatSummary={data.initialSeatSummary}
        schoolName={data.schoolName}
        schoolUdiseCode={data.schoolUdiseCode}
      />
    </div>
  );
}
