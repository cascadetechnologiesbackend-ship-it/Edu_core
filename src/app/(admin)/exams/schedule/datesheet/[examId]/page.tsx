import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";

export const dynamic = "force-dynamic";

export default async function PrintableDatesheetPage({
  params,
}: {
  params: { examId: string };
}) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(
    authRes.user.role,
    `/exams/schedule/datesheet/${params.examId}`,
    {
      id: authRes.user.id,
      email: authRes.user.email ?? undefined,
      schoolId: authRes.school.id,
    },
  );
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  let data: {
    exam: {
      id: string;
      name: string;
      examSeriesType: any;
      approvalStatus: any;
    };
    schoolName: string;
    udiseCode: string;
    classes: Array<{ id: string; displayName: string }>;
    schedules: Array<{
      id: string;
      classId: string;
      className: string;
      examDate: string;
      startTime: string;
      durationMinutes: number;
      subjectCode: string;
      subjectName: string;
      roomNumber: string;
    }>;
  } | null = null;

  try {
    data = await serverTrpcQuery("exams.getPrintableDatesheetData", {
      examId: params.examId,
    });
  } catch {
    redirect("/exams/dashboard");
  }

  if (!data) {
    notFound();
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href="/exams/schedule"
            className="text-sm font-medium text-blue-700 hover:underline"
          >
            &larr; Back to Exam Schedules
          </Link>
          <h1 className="mt-1 text-2xl font-bold text-slate-900">
            Datesheet — {data.exam.name}
          </h1>
          <p className="text-xs text-slate-600">
            {data.schoolName} | UDISE: {data.udiseCode} | Series: {data.exam.examSeriesType} | Status: {data.exam.approvalStatus}
          </p>
        </div>

        <a
          href={`/api/exams/datesheet/${data.exam.id}/pdf`}
          className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
        >
          Download Full Datesheet PDF
        </a>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="bg-slate-50 text-left text-xs text-slate-600">
              <th className="border-b border-slate-200 p-3">Class</th>
              <th className="border-b border-slate-200 p-3">Date</th>
              <th className="border-b border-slate-200 p-3">Time</th>
              <th className="border-b border-slate-200 p-3">Subject</th>
              <th className="border-b border-slate-200 p-3">Room</th>
            </tr>
          </thead>
          <tbody>
            {data.schedules.map((s) => (
              <tr key={s.id} className="border-b border-slate-100">
                <td className="p-3 font-medium">{s.className}</td>
                <td className="p-3">{s.examDate}</td>
                <td className="p-3">
                  {s.startTime} ({s.durationMinutes} min)
                </td>
                <td className="p-3">
                  {s.subjectName} ({s.subjectCode})
                </td>
                <td className="p-3">{s.roomNumber}</td>
              </tr>
            ))}
            {data.schedules.length === 0 && (
              <tr>
                <td colSpan={5} className="p-6 text-center text-slate-500">
                  No papers scheduled yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
