export const dynamic = "force-dynamic";

import React from "react";
import { notFound, redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import {
  SeatingPlannerClient,
  type SeatingPlannerScheduleItem,
  type InvigilatorOption,
} from "./SeatingPlannerClient";

export default async function ExamSeatingPlannerPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { scheduleId?: string };
}) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await serverTrpcQuery<{
    examId: string;
    examName: string;
    schedules: SeatingPlannerScheduleItem[];
    selectedScheduleId: string | null;
    initialProposal: any;
    invigilatorOptions: InvigilatorOption[];
  } | null>("exams.getSeatingPageData", {
    examId: params.id,
    ...(searchParams.scheduleId ? { scheduleId: searchParams.scheduleId } : {}),
  });

  if (!data) {
    notFound();
  }

  return (
    <div className="max-w-7xl mx-auto p-6">
      <SeatingPlannerClient
        examId={data.examId}
        examName={data.examName}
        schedules={data.schedules}
        selectedScheduleId={data.selectedScheduleId}
        initialProposal={data.initialProposal}
        invigilatorOptions={data.invigilatorOptions}
      />
    </div>
  );
}
