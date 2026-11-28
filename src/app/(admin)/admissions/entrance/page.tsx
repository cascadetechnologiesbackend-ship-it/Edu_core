import { redirect } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import {
  academicYears,
  admissionApplications,
  entranceAssessments,
} from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import EntranceClient from "./EntranceClient";

export const dynamic = "force-dynamic";

export default async function EntrancePage() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/admissions/entrance", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const [years, assessments, apps] = await Promise.all([
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, school.id),
        columns: { id: true, label: true, isActive: true },
      }),
      tx.query.entranceAssessments.findMany({
        where: eq(entranceAssessments.schoolId, school.id),
        orderBy: [desc(entranceAssessments.createdAt)],
      }),
      tx.query.admissionApplications.findMany({
        where: and(
          eq(admissionApplications.schoolId, school.id),
          eq(admissionApplications.isRteApplicant, false),
        ),
        columns: {
          id: true,
          applicationNumber: true,
          gradeAppliedFor: true,
          status: true,
          entranceScore: true,
          interviewScore: true,
          meritRank: true,
        },
      }),
    ]);
    return { years, assessments, apps };
  });

  return <EntranceClient initialData={data} userRole={ctx.role} />;
}
