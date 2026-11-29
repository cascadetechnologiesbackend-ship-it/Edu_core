export const dynamic = "force-dynamic";

import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { redirect } from "next/navigation";
import { withTenant } from "@/db";
import { academicYears } from "@/db/schema";
import { desc, eq } from "drizzle-orm";
import { listDataExportJobsWithProgress } from "@schoolmitra/backend/lib/dataExportService";
import DataExportClient from "./DataExportClient";

export default async function SettingsDataExportPage() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/settings/data-export", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/dashboard");

  const school = await requireSchool(ctx);
  const [ayRows, jobs] = await Promise.all([
    withTenant(school.id, (tx) =>
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, school.id),
        orderBy: [desc(academicYears.startDate)],
      }),
    ),
    listDataExportJobsWithProgress(school.id, {
      userId: ctx.userId,
      role: ctx.role,
      email: ctx.email,
    }),
  ]);

  return (
    <DataExportClient
      userRole={ctx.role}
      academicYears={ayRows.map((a) => ({
        id: a.id,
        label: a.label,
        isActive: a.isActive,
      }))}
      initialJobs={jobs}
    />
  );
}
