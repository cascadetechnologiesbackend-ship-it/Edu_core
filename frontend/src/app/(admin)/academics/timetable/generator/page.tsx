import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import TimetableGeneratorClient from "./TimetableGeneratorClient";

export const dynamic = "force-dynamic";

export default async function TimetableGeneratorPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }
  const access = assertRouteAccess(
    auth.user.role,
    "/academics/timetable/generator",
    {
      id: auth.user.id,
      email: auth.user.email,
      schoolId: auth.user.schoolId ?? undefined,
    },
  );
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const data = await serverTrpcQuery<{
    years: any[];
    sections: any[];
    bellPeriodsCount: number;
    latestRun: any;
  }>("timetable.getGeneratorPageData");

  return (
    <TimetableGeneratorClient
      academicYears={data.years}
      sections={data.sections}
      bellPeriodsCount={data.bellPeriodsCount}
      latestRun={data.latestRun}
    />
  );
}
