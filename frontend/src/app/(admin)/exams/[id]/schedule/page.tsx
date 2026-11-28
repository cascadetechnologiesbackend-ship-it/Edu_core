import { notFound, redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { exams, examScheduleProposals, classes, subjects } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { verifyExamOwnership } from "@/lib/examIsolation";
import ExamScheduleGeneratorClient from "./ExamScheduleGeneratorClient";

export const dynamic = "force-dynamic";

export default async function ExamIdSchedulePage({
  params,
}: {
  params: { id: string };
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ] as const);
  const access = assertRouteAccess(ctx.role, `/exams/${params.id}/schedule`, {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);
  const verification = await verifyExamOwnership(
    school.id,
    params.id,
    ctx,
    "examScheduleGeneratorPage",
  );
  if (!verification.success) {
    redirect("/exams/dashboard");
  }

  const data = await withTenant(school.id, async (tx) => {
    const [exam, proposalRows, classRows, subjRows] = await Promise.all([
      tx.query.exams.findFirst({
        where: and(eq(exams.id, params.id), eq(exams.schoolId, school.id)),
      }),
      tx.query.examScheduleProposals.findMany({
        where: and(
          eq(examScheduleProposals.schoolId, school.id),
          eq(examScheduleProposals.examId, params.id),
        ),
        orderBy: [asc(examScheduleProposals.proposedDate)],
      }),
      tx.query.classes.findMany({
        where: eq(classes.schoolId, school.id),
        columns: { id: true, displayName: true },
      }),
      tx.query.subjects.findMany({
        where: eq(subjects.schoolId, school.id),
        columns: { id: true, name: true, code: true },
      }),
    ]);

    if (!exam) return null;
    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
    const subjMap = new Map(subjRows.map((s) => [s.id, s]));

    return {
      exam,
      proposals: proposalRows.map((p) => ({
        id: p.id,
        classId: p.classId,
        className: classMap.get(p.classId) || "Class",
        subjectId: p.subjectId,
        subjectCode: subjMap.get(p.subjectId)?.code || "SUBJ",
        subjectName: subjMap.get(p.subjectId)?.name || "Subject",
        proposedDate: p.proposedDate,
        proposedStartTime: String(p.proposedStartTime).slice(0, 5),
        durationMinutes: p.durationMinutes,
        status: p.status,
      })),
    };
  });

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
      snapshot={
        data.exam.approvalSnapshot && typeof data.exam.approvalSnapshot === "object"
          ? (data.exam.approvalSnapshot as Record<string, any>)
          : null
      }
    />
  );
}
