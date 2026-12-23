import { notFound, redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import ExamScheduleGeneratorClient from "./ExamScheduleGeneratorClient";

export const dynamic = "force-dynamic";

export default async function ExamIdSchedulePage({
  params,
}: {
  params: { id: string };
}) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, `/exams/${params.id}/schedule`, {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  let data: {
    exam: {
      id: string;
      name: string;
      examSeriesType: any;
      approvalStatus: any;
      rejectionReason: string | null;
      approvalSnapshot: Record<string, any> | null;
    };
    proposals: any[];
  } | null = null;

  try {
    data = await serverTrpcQuery("exams.getIdScheduleData", { examId: params.id });
  } catch {
    redirect("/exams/dashboard");
  }

  if (!data) {
    notFound();
  }

  return (
    <ExamScheduleGeneratorClient
      examId={data.exam.id}
      examName={data.exam.name}
      examSeriesType={data.exam.examSeriesType}
      approvalStatus={data.exam.approvalStatus}
      rejectionReason={data.exam.rejectionReason ?? null}
      proposals={data.proposals}
      snapshot={data.exam.approvalSnapshot}
    />
  );
}
