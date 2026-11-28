import { redirect } from "next/navigation";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { withTenant } from "@/db";
import {
  academicYears,
  bellSchedule,
  classes,
  sections,
  timetableGenerationRuns,
} from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import TimetableGeneratorClient from "./TimetableGeneratorClient";

export const dynamic = "force-dynamic";

export default async function TimetableGeneratorPage() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
  const access = assertRouteAccess(ctx.role, "/academics/timetable/generator", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);

  const data = await withTenant(school.id, async (tx) => {
    const [years, classRows, sectionRows, bellRows, latestRun] = await Promise.all([
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, school.id),
        orderBy: [desc(academicYears.startDate)],
        columns: { id: true, label: true, isActive: true },
      }),
      tx.query.classes.findMany({
        where: and(
          eq(classes.schoolId, school.id),
          eq(classes.isActive, true),
          isNull(classes.deletedAt),
        ),
        orderBy: [asc(classes.sortOrder)],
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
      tx.query.bellSchedule.findMany({
        where: and(
          eq(bellSchedule.schoolId, school.id),
          eq(bellSchedule.isActive, true),
        ),
        columns: { id: true },
      }),
      tx.query.timetableGenerationRuns.findFirst({
        where: eq(timetableGenerationRuns.schoolId, school.id),
        orderBy: [desc(timetableGenerationRuns.createdAt)],
        columns: {
          id: true,
          configId: true,
          status: true,
          qualityScore: true,
          timetableVersion: true,
          conflicts: true,
        },
      }),
    ]);

    const classMap = new Map(classRows.map((c) => [c.id, c.displayName]));
    return {
      years,
      sections: sectionRows.map((s) => ({
        id: s.id,
        label: `${classMap.get(s.classId) || "Class"} - ${s.name}`,
      })),
      bellPeriodsCount: bellRows.length,
      latestRun: latestRun
        ? {
            ...latestRun,
            conflicts: (latestRun.conflicts as Record<string, unknown>) || {},
          }
        : null,
    };
  });

  return (
    <TimetableGeneratorClient
      academicYears={data.years}
      sections={data.sections}
      bellPeriodsCount={data.bellPeriodsCount}
      latestRun={data.latestRun}
    />
  );
}
