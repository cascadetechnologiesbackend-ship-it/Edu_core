import { redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import { reportCardTemplates, schools } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import ReportCardTemplatesClient from "./ReportCardTemplatesClient";

export const dynamic = "force-dynamic";

export default async function ReportCardTemplatesPage() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/settings/report-cards", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const [schoolRow, templates] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
        columns: { board: true },
      }),
      tx.query.reportCardTemplates.findMany({
        where: eq(reportCardTemplates.schoolId, school.id),
        orderBy: [desc(reportCardTemplates.createdAt)],
      }),
    ]);

    return {
      defaultBoard: (schoolRow?.board || "CBSE") as
        | "CBSE"
        | "ICSE"
        | "STATE_BOARD"
        | "IGCSE"
        | "IB",
      templates: templates.map((t) => ({
        id: t.id,
        board: t.board,
        classCategory: t.classCategory,
        templateKey: t.templateKey,
        isDefault: t.isDefault,
      })),
    };
  });

  return <ReportCardTemplatesClient {...data} />;
}
