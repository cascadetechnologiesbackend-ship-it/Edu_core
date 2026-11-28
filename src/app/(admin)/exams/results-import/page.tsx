import { redirect } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { academicYears, boardResultImports, classes, schools } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import BoardResultImportClient from "./BoardResultImportClient";

export const dynamic = "force-dynamic";

export default async function BoardResultImportPage() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/exams/results-import", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const [schoolRow, years, classRows, imports] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
        columns: { board: true },
      }),
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, school.id),
        orderBy: [desc(academicYears.startDate)],
        columns: { id: true, label: true, isActive: true },
      }),
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, school.id), eq(classes.isActive, true)),
        orderBy: [asc(classes.sortOrder)],
        columns: { id: true, displayName: true },
      }),
      tx.query.boardResultImports.findMany({
        where: eq(boardResultImports.schoolId, school.id),
        orderBy: [desc(boardResultImports.createdAt)],
      }),
    ]);

    return {
      defaultBoard: (schoolRow?.board || "CBSE") as
        | "CBSE"
        | "ICSE"
        | "STATE_BOARD"
        | "IGCSE"
        | "IB",
      academicYears: years,
      classes: classRows,
      imports: imports.map((i) => ({
        id: i.id,
        importBatchId: i.importBatchId,
        fileName: i.fileName,
        status: i.status,
        rowCount: Array.isArray(i.parsedPayload) ? i.parsedPayload.length : 0,
      })),
    };
  });

  const canCommit = ctx.role === "PRINCIPAL" || ctx.role === "SUPER_ADMIN";

  return <BoardResultImportClient {...data} canCommit={canCommit} />;
}
