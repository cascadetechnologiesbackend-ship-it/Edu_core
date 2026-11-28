import { redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import {
  classSubjects,
  classes,
  curriculumMappings,
  subjects,
} from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import CurriculumClient from "./CurriculumClient";

export const dynamic = "force-dynamic";

export default async function CurriculumPage() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/academics/curriculum", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const [mappings, subjectRows, classRows, csRows] = await Promise.all([
      tx.query.curriculumMappings.findMany({
        where: eq(curriculumMappings.schoolId, school.id),
        orderBy: [asc(curriculumMappings.gradeLevel), asc(curriculumMappings.externalCode)],
      }),
      tx.query.subjects.findMany({
        where: and(eq(subjects.schoolId, school.id), eq(subjects.isActive, true)),
        orderBy: [asc(subjects.name)],
        columns: { id: true, name: true, code: true },
      }),
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, school.id), eq(classes.isActive, true)),
        orderBy: [asc(classes.sortOrder)],
        columns: { id: true, displayName: true, gradeLevel: true },
      }),
      tx.query.classSubjects.findMany({
        where: eq(classSubjects.schoolId, school.id),
        columns: {
          id: true,
          classId: true,
          subjectId: true,
          languageRole: true,
          medium: true,
          electiveBlockGroup: true,
        },
      }),
    ]);

    return { mappings, subjectRows, classRows, csRows };
  });

  return <CurriculumClient initialData={data} />;
}
