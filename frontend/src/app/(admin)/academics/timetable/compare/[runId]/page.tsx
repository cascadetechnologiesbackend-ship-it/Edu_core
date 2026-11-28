import { notFound, redirect } from "next/navigation";
import { and, asc, eq, isNull } from "drizzle-orm";
import { withTenant } from "@/db";
import { classes, sections, subjects, timetablePeriods } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getTimetableDraftGrid } from "@schoolmitra/backend/lib/timetableGenerator";
import CompareTimetableClient from "./CompareTimetableClient";

export const dynamic = "force-dynamic";

export default async function CompareTimetablePage({
  params,
}: {
  params: { runId: string };
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
  const access = assertRouteAccess(
    ctx.role,
    `/academics/timetable/compare/${params.runId}`,
    { id: ctx.userId, email: ctx.email },
  );
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);
  const draft = await getTimetableDraftGrid(school.id, params.runId).catch(() => null);
  if (!draft) {
    notFound();
  }

  const { sectionOptions, currentSlots } = await withTenant(school.id, async (tx) => {
    const [classRows, sectionRows, subjectRows, activePeriods] = await Promise.all([
      tx.query.classes.findMany({
        where: and(
          eq(classes.schoolId, school.id),
          eq(classes.isActive, true),
          isNull(classes.deletedAt),
        ),
        columns: { id: true, displayName: true },
      }),
      tx.query.sections.findMany({
        where: and(
          eq(sections.schoolId, school.id),
          eq(sections.isActive, true),
          isNull(sections.deletedAt),
        ),
        orderBy: [asc(sections.name)],
        columns: { id: true, name: true, classId: true },
      }),
      tx.query.subjects.findMany({
        where: eq(subjects.schoolId, school.id),
        columns: { id: true, name: true },
      }),
      tx.query.timetablePeriods.findMany({
        where: and(
          eq(timetablePeriods.schoolId, school.id),
          eq(timetablePeriods.isActive, true),
        ),
        orderBy: [asc(timetablePeriods.periodNumber)],
      }),
    ]);

    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
    const subjMap = new Map(subjectRows.map((s) => [s.id, s.name]));

    return {
      sectionOptions: sectionRows.map((s) => ({
        id: s.id,
        label: `${classMap.get(s.classId) || "Class"} - ${s.name}`,
      })),
      currentSlots: activePeriods.map((p) => ({
        sectionId: p.sectionId,
        dayOfWeek: p.dayOfWeek,
        periodNumber: p.periodNumber,
        subjectName: p.subjectId ? subjMap.get(p.subjectId) || "Subject" : "Free",
        teacherName: p.teacherId || "—",
        roomNumber: p.roomNumber,
      })),
    };
  });

  return (
    <CompareTimetableClient
      runId={draft.runId}
      timetableVersion={draft.timetableVersion}
      sections={sectionOptions}
      currentSlots={currentSlots}
      draftSlots={draft.slots}
    />
  );
}
