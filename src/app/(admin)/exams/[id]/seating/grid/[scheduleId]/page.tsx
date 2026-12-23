export const dynamic = "force-dynamic";

import React from "react";
import { notFound, redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { SeatingGridView } from "@/components/exams/SeatingGridView";

export default async function PrintableSeatingGridPage({
  params,
  searchParams,
}: {
  params: { id: string; scheduleId: string };
  searchParams: { mode?: string };
}) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const mode =
    searchParams.mode === "NOTICE_BOARD" ? "NOTICE_BOARD" : "INVIGILATOR";

  let grid: any = null;
  try {
    grid = await serverTrpcQuery("exams.getSeatingGridPageData", {
      scheduleId: params.scheduleId,
      mode,
    });
  } catch {
    notFound();
  }

  if (!grid) {
    notFound();
  }

  return (
    <div className="max-w-7xl mx-auto p-6">
      <SeatingGridView
        grid={grid}
        basePathForModeSwitch={`/exams/${params.id}/seating/grid/${params.scheduleId}`}
        backHref={`/exams/${params.id}/seating?scheduleId=${params.scheduleId}`}
        backLabel="Back to Seating Planner"
        allowNoticeBoardToggle={true}
      />
    </div>
  );
}
