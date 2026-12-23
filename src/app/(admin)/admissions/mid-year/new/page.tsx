import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { MidYearWizardClient } from "./MidYearWizardClient";
import type { IntakeGradeSeatSummaryResult } from "../../new/actions";

interface MidYearWizardData {
  school: {
    id: string;
    name: string;
    udiseCode: string | null;
  };
  academicYear: {
    id: string;
    label: string;
    startDate: string | Date;
    endDate: string | Date;
  } | null;
  availableGrades: Array<{ grade: string; displayName: string }>;
  initialSeatSummary: IntakeGradeSeatSummaryResult;
  privacyNoticeTitle: string;
  privacyNoticeContent: string;
  midYearRequiresTcVerification: boolean;
}

export default async function MidYearAdmissionPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/admissions/mid-year/new", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const data = await serverTrpcQuery<MidYearWizardData>(
    "admissions.getMidYearWizardData",
  );

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto">
      <MidYearWizardClient
        school={data.school}
        academicYear={data.academicYear}
        availableGrades={data.availableGrades}
        initialSeatSummary={data.initialSeatSummary}
        privacyNoticeTitle={data.privacyNoticeTitle}
        privacyNoticeContent={data.privacyNoticeContent}
        midYearRequiresTcVerification={data.midYearRequiresTcVerification}
        viewerRole={auth.user.role}
      />
    </div>
  );
}
