import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { and, asc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { exams, examSchedules, classes, subjects, schools } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { verifyExamOwnership } from "@/lib/examIsolation";

export const dynamic = "force-dynamic";

export default async function PrintableDatesheetPage({
  params,
}: {
  params: { examId: string };
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ] as const);
  const access = assertRouteAccess(
    ctx.role,
    `/exams/schedule/datesheet/${params.examId}`,
    { id: ctx.userId, email: ctx.email },
  );
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);
  const verification = await verifyExamOwnership(
    school.id,
    params.examId,
    ctx,
    "printableDatesheet",
  );
  if (!verification.success) {
    redirect("/exams/dashboard");
  }

  const data = await withTenant(school.id, async (tx) => {
    const [exam, schoolRow, scheduleRows, classRows, subjectRows] =
      await Promise.all([
        tx.query.exams.findFirst({
          where: and(eq(exams.id, params.examId), eq(exams.schoolId, school.id)),
        }),
        tx.query.schools.findFirst({
          where: eq(schools.id, school.id),
          columns: { name: true, udiseCode: true },
        }),
        tx.query.examSchedules.findMany({
          where: and(
            eq(examSchedules.schoolId, school.id),
            eq(examSchedules.examId, params.examId),
          ),
          orderBy: [asc(examSchedules.examDate), asc(examSchedules.startTime)],
        }),
        tx.query.classes.findMany({
          where: eq(classes.schoolId, school.id),
          orderBy: [asc(classes.sortOrder)],
          columns: { id: true, displayName: true },
        }),
        tx.query.subjects.findMany({
          where: eq(subjects.schoolId, school.id),
          columns: { id: true, name: true, code: true },
        }),
      ]);

    if (!exam) return null;
    const subjMap = new Map(subjectRows.map((s) => [s.id, s]));
    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));

    return {
      exam,
      schoolName: schoolRow?.name || "School",
      udiseCode: schoolRow?.udiseCode?.trim() || "UNKNOWN",
      classes: classRows,
      schedules: scheduleRows.map((s) => ({
        id: s.id,
        classId: s.classId,
        className: classMap.get(s.classId) || "Class",
        examDate: s.examDate,
        startTime: String(s.startTime).slice(0, 5),
        durationMinutes: s.durationMinutes,
        subjectCode: subjMap.get(s.subjectId)?.code || "SUBJ",
        subjectName: subjMap.get(s.subjectId)?.name || "Subject",
        roomNumber: s.roomNumber || "Assigned",
      })),
    };
  });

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
