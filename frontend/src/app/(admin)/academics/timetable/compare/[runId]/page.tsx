import { notFound, redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import CompareTimetableClient from "./CompareTimetableClient";

export const dynamic = "force-dynamic";

export default async function CompareTimetablePage({
  params,
}: {
  params: { runId: string };
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }
  const access = assertRouteAccess(
    auth.user.role,
    `/academics/timetable/compare/${params.runId}`,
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
    runId: string;
    timetableVersion: number;
    sections: Array<{ id: string; label: string }>;
    currentSlots: any[];
    draftSlots: any[];
  } | null>("timetable.getComparePageData", { runId: params.runId }).catch(
    () => null,
  );

  if (!data) {
    notFound();
  }

  return (
    <CompareTimetableClient
      runId={data.runId}
      timetableVersion={data.timetableVersion}
      sections={data.sections}
      currentSlots={data.currentSlots}
      draftSlots={data.draftSlots}
    />
  );
}
